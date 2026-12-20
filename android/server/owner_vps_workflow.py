"""Internal owner-only VPS sequence. Fixed stage adapters, no process/network entry point."""
from __future__ import annotations
from dataclasses import dataclass
import ipaddress
import re
import sqlite3

IDENT=re.compile(r"[A-Za-z0-9._:-]{1,100}\Z")
PHASES=("enroll","prepare")
TRANSITION={
    "enroll":("registered","prepare"),
    "prepare":("prepared","done"),
}
WAIT=frozenset({"pending","running","queued","waiting"})
REASONS=frozenset({"ownership_unverified","invalid_policy","another_run","identity_changed",
    "enrollment_refused","unverified_pending_phase","previous_result_unknown","prepare_failed",
    "manual_restart_required","preserve_port_driver_missing","ssh_proof_missing","technical_binding_missing",
    "profile_rejected","node_failed","authorization_changed","rollback_verified","recovery_required",
    "existing_host","temporary_unavailable"})

@dataclass(frozen=True)
class TrustedPlan:
    # Construct only by the approved signed local authority, never from app args.
    binding_id: str
    server_id: str
    ip: str
    initial_port: int
    # null means keep 22. Applied as a different approved recipe, not bypass of cutover.
    requested_port: int|None

def new_input(ip,new_port):
    if type(ip) is not str or len(ip)>46 or "%" in ip:
        raise ValueError("invalid_address")
    ip=ipaddress.ip_address(ip.strip())
    if not ip.is_global or ip.is_multicast or getattr(ip,"ipv4_mapped",None):
        raise ValueError("invalid_address")
    if new_port is not None and (type(new_port) is not int or not 1024<=new_port<=65535 or new_port==2222):
        raise ValueError("invalid_port")
    return str(ip),new_port

def validate_plan(plan,ip,new_port):
    return type(plan) is TrustedPlan and bool(IDENT.fullmatch(plan.binding_id)) and bool(IDENT.fullmatch(plan.server_id)) \
        and plan.ip==ip and plan.initial_port==22 and plan.requested_port==new_port

def schema(db):
    # Reuse the prevalidated private queue database, no network/permissions at import.
    db.execute("""CREATE TABLE IF NOT EXISTS vps_owner_flow (
         id TEXT PRIMARY KEY, server_id TEXT NOT NULL UNIQUE,
         ip TEXT NOT NULL UNIQUE, desired_port INTEGER,
         phase TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, flow_started INTEGER NOT NULL,
         claim TEXT NOT NULL DEFAULT 'idle')""")
    db.commit()

class OwnerWorkflow:
    def __init__(self,opener,adapter,clock,*,reviewed_staging=False):
        if reviewed_staging is not True:raise ValueError("reviewed_staging_required")
        self.open=opener
        self.adapter=adapter
        self.clock=clock
        with self.open() as db:schema(db)

    def start(self,ip,new_port=None):
        """One owner HTTP click: this may read local trust and journal intent, never perform remote actions."""
        ip,new_port=new_input(ip,new_port)
        plan=self.adapter.lookup_trusted_plan(ip,22,new_port)
        if not validate_plan(plan,ip,new_port):
            return {"state":"blocked","stage":"enroll","reason":"ownership_unverified"}
        with self.open() as db:
            db.execute("BEGIN IMMEDIATE")
            row=db.execute("SELECT id,server_id,ip,desired_port,phase,state,reason FROM vps_owner_flow WHERE id=? OR ip=? OR server_id=?",
                       (plan.binding_id,ip,plan.server_id)).fetchall()
            target=(plan.binding_id,plan.server_id,ip,new_port)
            if row:
                if len(row)!=1 or row[0][:4]!=target:
                    return {"state":"blocked","stage":"enroll","reason":"another_run"}
                return self._safe(row[0])
            if not self.adapter.is_reserved_fresh(plan):
                return {"state":"blocked","stage":"enroll","reason":"existing_host"}
            db.execute("INSERT INTO vps_owner_flow VALUES (?,?,?,?,'enroll','queued','',?,'idle')",
                       (*target,int(self.clock())))
        return {"id":plan.binding_id,"state":"queued","stage":"enroll","ip":ip,"newPort":new_port}

    @staticmethod
    def _safe(row):
        rid,sid,ip,port,phase,state,reason,*_=row
        out={"id":rid,"ip":ip,"newPort":port,"stage":phase,"state":state}
        if phase=="done" and state=="ready":out["serverId"]=sid
        if reason in REASONS:out["reason"]=reason
        return out

    def statuses(self):
        with self.open() as db:
            rows=db.execute("""SELECT id,server_id,ip,desired_port,phase,state,reason
                               FROM vps_owner_flow ORDER BY flow_started DESC LIMIT 20""").fetchall()
        return [self._safe(r) for r in rows]

    def _write(self,row,*,phase=None,state,reason='',claim):
        with self.open() as db:
            c=db.execute("""UPDATE vps_owner_flow SET phase=?,state=?,reason=?,claim=?
                            WHERE id=? AND phase=? AND claim=? AND state=?""",
                (phase or row[4],state,reason,claim,row[0],row[4],row[7],row[5]))
            return c.rowcount==1

    def tick_one(self):
        """Only under the existing exclusive worker lock. Observe separated atomic jobs."""
        with self.open() as db:
            rows=db.execute("""SELECT id,server_id,ip,desired_port,phase,state,reason,claim
                              FROM vps_owner_flow
                              WHERE state IN ('queued','active') ORDER BY flow_started LIMIT 20""").fetchall()
        for row in rows:
            try:
                if self._tick(row):return True
            except (OSError,ValueError,TypeError):
                if self._write(row,state="review",reason="temporary_unavailable",claim=row[7]):
                    return True
        return False

    def reconcile_once(self):
        """Internal read-only recovery of a previously claimed send with late evidence."""
        with self.open() as db:
            rows=db.execute("""SELECT id,server_id,ip,desired_port,phase,state,reason,claim
                               FROM vps_owner_flow WHERE state='review' AND claim='sent'
                               AND reason IN ('previous_result_unknown','temporary_unavailable')
                               ORDER BY flow_started LIMIT 20""").fetchall()
        for row in rows:
            rid,sid,ip,new,phase,*_=row
            try:
                plan=self.adapter.lookup_trusted_plan(ip,22,new)
                if not validate_plan(plan,ip,new) or (plan.binding_id,plan.server_id)!=(rid,sid):
                    continue
                found=self.adapter.observe(plan,phase)
            except (OSError,ValueError,TypeError):
                continue
            if type(found) is dict and found.get("id")==sid and found.get("workflow")==rid:
                return self._write(row,state="active",claim="sent")
        return False

    def _tick(self,row):
        rid,sid,ip,new,phase,state,_,claim=row
        if phase not in PHASES:return False
        plan=self.adapter.lookup_trusted_plan(ip,22,new)
        if not validate_plan(plan,ip,new) or (plan.binding_id,plan.server_id)!=(rid,sid):
            return self._write(row,state="blocked",reason="authorization_changed",claim=claim)

        report=self.adapter.observe(plan,phase)  # reads existing trusted state only
        if report is None:
            if claim=="sent":
                # A crash or lost response after a claimed send is not permission to resubmit.
                return self._write(row,state="review",reason="previous_result_unknown",claim=claim)
            if phase=="prepare" and new is None and not self.adapter.supports_retaining22(plan):
                return self._write(row,state="blocked",reason="preserve_port_driver_missing",claim=claim)
            if not self._write(row,state="active",claim="sent"):return False
            try:
                self.adapter.submit_stage(plan,phase)  # fixed, phase-unique and idempotent job API
            except Exception:
                current=(*row[:5],"active",row[6],"sent")
                self._write(current,state="review",reason="previous_result_unknown",claim="sent")
            return True

        # A report is already sanitized and tied to the exact server/flow by the local adapter.
        if type(report) is not dict or report.get("id")!=sid or report.get("workflow")!=rid:
            return self._write(row,state="review",reason="identity_changed",claim=claim)
        st=report.get("state")
        if type(st) is not str:
            return self._write(row,state="review",reason="identity_changed",claim=claim)
        if st in WAIT:
            return state!="active" and self._write(row,state="active",claim="sent")
        if st!=TRANSITION[phase][0]:
            r=report.get("reason")
            if st=="prepared_restart_pending":r="manual_restart_required"
            elif st=="network_rolled_back":r="rollback_verified"
            if r not in REASONS:r={"enroll":"enrollment_refused","prepare":"prepare_failed"}[phase]
            return self._write(row,state="blocked",reason=r,claim=claim)
        if phase=="prepare":
            ssh=report.get("ssh")
            expected="retained22_verified" if new is None else "new_verified"
            if report.get("phase")!="final_check" or report.get("port")!=(22 if new is None else new) or ssh!=expected:
                return self._write(row,state="review",reason="ssh_proof_missing",claim=claim)
        after=TRANSITION[phase][1]
        return self._write(row,phase=after,state=("ready" if after=="done" else "queued"),claim="idle")
