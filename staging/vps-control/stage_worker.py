"""Stage queue/Unix worker for two fixed actions. No shell, sudo, HTTP or secrets."""
from pathlib import Path
import os
import sqlite3
import stat
import time

from vps_workflow_bridge import ONE_CLICK_COMMANDS, one_click_worker

from control_vps import (COMMANDS, PUBLIC_PREP_COMMANDS, PHASES, SSH_STATES, REASONS, SELECT_ID, VpsUnavailable,
                         data_ip, valid_port, peer_uid, receive, request_body, send)


class StageQueue:
    def __init__(self, path, *, enroll_driver, preparation_driver=None, node_driver=None, workflow=None):
        path = Path(path)
        # Private worker-owned directory. SQLite and journals never in a public/temp shared folder.
        parent=path.parent.lstat()
        if not stat.S_ISDIR(parent.st_mode) or parent.st_uid != os.geteuid() or parent.st_mode & 0o077:
            raise ValueError("private_worker_directory_required")
        fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        try:
            st=os.fstat(fd)
            if not stat.S_ISREG(st.st_mode) or st.st_uid != os.geteuid() or st.st_nlink!=1 or st.st_mode & 0o077:
                raise ValueError("private_worker_database_required")
        finally:
            os.close(fd)
        self.path = path
        self.enroll_driver = enroll_driver
        self.preparation_driver = preparation_driver
        self.workflow = workflow
        with sqlite3.connect(path) as db:
            db.executescript("""
              CREATE TABLE IF NOT EXISTS enrolled(
                id TEXT PRIMARY KEY, ip TEXT NOT NULL, port INTEGER NOT NULL, UNIQUE(ip,port));
              CREATE TABLE IF NOT EXISTS prep(
                id TEXT PRIMARY KEY REFERENCES enrolled(id), new_port INTEGER NOT NULL,
                bbr INTEGER NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL,
                created INTEGER NOT NULL, phase TEXT NOT NULL DEFAULT 'queued',
                ssh TEXT NOT NULL DEFAULT 'unknown');
            """)
            fields={v[1] for v in db.execute("PRAGMA table_info(prep)")}
            if 'phase' not in fields:
                db.execute("ALTER TABLE prep ADD COLUMN phase TEXT NOT NULL DEFAULT 'queued'")
            if 'ssh' not in fields:
                db.execute("ALTER TABLE prep ADD COLUMN ssh TEXT NOT NULL DEFAULT 'unknown'")

        self.nodes=None
        if node_driver is not None:
            from node_queue import NodeQueue
            self.nodes=NodeQueue(path,node_driver)

    @property
    def can_install_nodes(self):
        return self.nodes is not None

    def state(self):
        with sqlite3.connect(self.path) as db:
            rows = db.execute("""
                SELECT e.id, e.ip,
                    CASE WHEN p.state IN ('prepared','prepared_restart_pending') THEN p.new_port ELSE e.port END,
                    coalesce(p.state,'registered'), coalesce(p.reason,''),
                    coalesce(p.phase,'queued'), coalesce(p.ssh,'unknown')
                FROM enrolled e LEFT JOIN prep p ON p.id=e.id ORDER BY e.id LIMIT 40
            """)
            items=[dict(id=i, ip=a, port=p, state=s, reason=r, phase=f, ssh=h) for i,a,p,s,r,f,h in rows]
        if self.nodes is not None:self.nodes.status(items)
        return {"canPrepare": self.preparation_driver is not None, "canInstallNodes":self.can_install_nodes,
                "items":items}

    def handle(self, op, args):
        if op in ONE_CLICK_COMMANDS:
            return one_click_worker(self.workflow,op,args)
        args = request_body(op, args)
        if op == "vpsStatus":
            return self.state()
        if op == "vpsEnroll":
            try:
                # The driver is independently trusted; it resolves prior ownership and pins,
                # never using the caller as a grant maker. Failed SSH raises before this write.
                accepted = self.enroll_driver(args["ip"], args.get("port"))
                if accepted is None:
                    return {"state": "first_contact_required"}
                instance, ip, port = accepted
                if (type(instance) is not str or not SELECT_ID.fullmatch(instance)
                        or data_ip(ip) != args["ip"] or valid_port(port) != args.get("port", port)):
                    return {"state":"refused","reason":"conflict"}
                with sqlite3.connect(self.path, isolation_level="IMMEDIATE") as db:
                    db.execute("BEGIN IMMEDIATE")
                    matches = db.execute("SELECT id,ip,port FROM enrolled WHERE id=? OR (ip=? AND port=?)",
                                         (instance, ip, port)).fetchall()
                    if matches:
                        if matches == [(instance, ip, port)]:
                            return {"state": "already_registered"}
                        return {"state": "refused", "reason": "conflict"}
                    db.execute("INSERT INTO enrolled VALUES(?,?,?)", (instance, ip, port))
            except Exception:
                return {"state": "refused", "reason": "adapter_failed"}
            return {"state": "registered"}
        if op == "vpsPrepare":
            if self.preparation_driver is None:
                return {"state": "refused", "reason": "prepare_not_wired"}
            with sqlite3.connect(self.path, isolation_level="IMMEDIATE") as db:
                db.execute("BEGIN IMMEDIATE")
                host = db.execute("SELECT port FROM enrolled WHERE id=?", (args["id"],)).fetchone()
                if host != (22,):
                    return {"state": "refused", "reason": "host_not_verified"}
                existing = db.execute("SELECT new_port,bbr,state,reason FROM prep WHERE id=?", (args["id"],)).fetchone()
                if existing:
                    if existing[:2] == (args["port"], int(args["bbr"])):
                        return {"state": existing[2], "reason": existing[3] or "already_started_or_finished"}
                    return {"state": "refused", "reason": "conflict"}
                db.execute("INSERT INTO prep(id,new_port,bbr,state,reason,created) VALUES(?,?,?,'queued','',?)",
                           (args["id"], args["port"], int(args["bbr"]), int(time.time())))
            return {"state": "queued"}
        if op == "vpsInstallNode":
            if self.nodes is None:return {"state":"refused","reason":"binding_required"}
            return self.nodes.queue(args["id"])
        raise ValueError("invalid_operation")

    def drain_one(self):
        """One fixed job for the separate private executor, never executed by HTTP."""
        if self.workflow is not None and (self.workflow.reconcile_once() or self.workflow.tick_one()):
            return True
        if self.drain_preparation():
            return True
        return self.nodes is not None and self.nodes.drain_one()

    def drain_preparation(self):
        if self.preparation_driver is None:
            return False
        with sqlite3.connect(self.path, isolation_level="IMMEDIATE") as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("""
                SELECT p.id,e.ip,e.port,p.new_port,p.bbr
                FROM prep p JOIN enrolled e ON e.id=p.id WHERE p.state='queued' ORDER BY p.created LIMIT 1
            """).fetchone()
            if row is None:
                return False
            db.execute("UPDATE prep SET state='running',phase='preflight' WHERE id=?",(row[0],))
        def report(phase, ssh):
            if type(phase) is not str or phase not in PHASES - {"queued"} or type(ssh) is not str or ssh not in SSH_STATES:
                raise ValueError("invalid_progress")
            with sqlite3.connect(self.path) as db:
                db.execute("UPDATE prep SET phase=?,ssh=? WHERE id=? AND state='running'",
                           (phase,ssh,row[0]))
        try:
            if row[-1] not in (0, 1):
                raise ValueError()
            state, reason = self.preparation_driver(*row[:-1], bool(row[-1]), report=report)
            if state not in {"prepared","prepared_restart_pending","refused","stopped_before_changes",
                             "network_rolled_back","recovery_required"}:
                raise ValueError()
            if reason not in REASONS:
                reason = ""
        except Exception:
            state, reason = "recovery_required", "adapter_failed"
        with sqlite3.connect(self.path) as db:
            phase, ssh = db.execute("SELECT phase,ssh FROM prep WHERE id=?", (row[0],)).fetchone()
            if state in ("prepared","prepared_restart_pending") and (phase, ssh) != ("final_check","new_verified"):
                state, reason, ssh = "recovery_required", "independent_ssh_not_verified", "unverified"
            if state == "network_rolled_back" and ssh != "old_verified":
                state, reason, ssh = "recovery_required", "recovery_not_verified", "unverified"
            if state == "recovery_required":
                ssh = "unverified"
            db.execute("UPDATE prep SET state=?,reason=?,ssh=? WHERE id=? AND state='running'",
                       (state, reason, ssh, row[0]))
        return True


def handle_one(conn, *, stage, caller_uid, public_prep_release=False):
    """Accept only the configured non-root local BFF peer and one bounded frame."""
    try:
        conn.settimeout(3)
        if caller_uid <= 0 or peer_uid(conn) != caller_uid:
            raise VpsUnavailable("unauthorized_peer")
        msg = receive(conn)
        allowed = PUBLIC_PREP_COMMANDS if public_prep_release is True else COMMANDS
        if set(msg) != {"op", "args"} or msg["op"] not in allowed:
            raise ValueError()
        send(conn, stage.handle(msg["op"], msg["args"]))
    except (OSError, TypeError, ValueError, VpsUnavailable, RecursionError):
        try:
            send(conn, {"state": "refused"})
        except (OSError, ValueError):
            pass
