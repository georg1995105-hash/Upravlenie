
"""Fixed read-only host measurements for the dedicated independently pinned SSH observer."""
import os,re,sqlite3,subprocess
from pathlib import Path
from command_gate import require,SHA
from fresh_signed_pipeline import signed_fields
from transition import AFTER
from reboot_release import BOOT,KERNEL
from watchdog import MANAGED
STATUS={"enroll":"key_verified",**AFTER,"keep_22_final":"retained22_under_final_policy",
        "preboot":"preboot_verified","reboot":"postboot_verified"}

def _cmd(a):
    x=subprocess.run(a,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
       check=False,timeout=5,cwd="/",env={"PATH":"/usr/bin:/usr/sbin","LC_ALL":"C"})
    require(x.returncode==0 and len(x.stdout)<=32768,"guest_readonly_evidence_failed")
    return x.stdout.decode("utf-8").strip()

class GuestFacts:
    def __init__(self,approval,executor,retention,guard,ledger,runtime,meta,clock,*,cmd=_cmd):
        self.approval=approval;self.executor=executor;self.retention=retention;self.guard=guard
        self.ledger=ledger;self.h=runtime;self.meta=meta;self.clock=clock;self.cmd=cmd
    def phase_seen(self,s,step):
        if s.plan.requested_port is not None:
            row=self.executor.journal.state(s.plan.binding_id)
            return row is not None and row[0]==STATUS[step] and row[1]==""
        if self.retention is None:return False
        with sqlite3.connect("file:"+str(self.retention.path)+"?mode=ro",uri=True,timeout=2) as db:
            x=db.execute("SELECT phase,pending FROM keep22 WHERE owner_binding=? AND instance=? AND job=?",
               (self.retention.binding,s.plan.server_id,s.plan.binding_id)).fetchone()
        return x==(STATUS[step],"")
    def final_native(self,s,after,now,port):
        p=s.plan;h=self.h
        h.observe()
        orig=h.storage.read_boot(p.binding_id);boot=Path("/proc/sys/kernel/random/boot_id").read_text().strip()
        require(type(orig) is str and BOOT.fullmatch(orig) and BOOT.fullmatch(boot),"invalid_local_boot_identity")
        target=self.meta["target_kernel"]
        require(type(target) is str and KERNEL.fullmatch(target),"unknown_signed_kernel_target")
        for stem in ("vmlinuz-","initrd.img-"):
            f=Path("/boot")/(stem+target)
            require(f.is_file() and not f.is_symlink() and f.lstat().st_uid==0,"signed_boot_image_missing")
        guard=self.guard.store.read()
        require(guard["job"]==p.binding_id and type(guard["due"]) is int,"boot_guard_missing")
        record=self.ledger.get(p.binding_id)
        if after:
            require(record is not None and record[1]==orig and record[3] in ("claimed","verified") and
                    boot!=orig and os.uname().release==target and record[6]==guard["due"] and
                    guard["state"] in ("armed","committed"),"new_actual_boot_not_bound")
            if guard["state"]=="armed":self.guard.active(p.binding_id,guard["due"])
            else:require(record[3]=="verified","postboot_guard_not_committed")
        else:
            require(record is None and boot==orig,"unexpected_boot_or_prior_reboot")
            self.guard.active(p.binding_id,guard["due"])
        mode=h.assets.mode
        require(h.process.verify_ssh_effective({port},mode) is True and
          h.process.verify_ufw_effective({port},h.assets.sources) is True and
          self.cmd(("/usr/bin/systemctl","is-enabled","ufw.service"))=="enabled" and
          self.cmd(("/usr/bin/systemctl","is-active","ufw.service"))=="active" and
          self.cmd(("/usr/bin/systemctl","is-enabled","fail2ban.service"))=="enabled" and
          self.cmd(("/usr/bin/systemctl","is-active","fail2ban.service"))=="active" and
          "Status for the jail: sshd" in h.process.run(("/usr/bin/fail2ban-client","status","sshd")),
          "actual_secure_access_not_verified")
        from ubuntu_steps import pending_updates
        candidates,indexes=h.apt.catalog.load(rehash=True,with_indexes=True)
        security,other=pending_updates(h.apt.run,indexes)
        require(len(other)==self.meta["pending_other_updates"],"local_pending_updates_changed")
        require(not self.cmd(("/usr/bin/dpkg","--audit")),"local_dpkg_not_clean")
        if candidates.versions:
            from fixed_guest_apt_unit import _installed_exactly
            names=tuple(v.split("=",1)[0] for v in candidates.versions)
            status=self.cmd(("/usr/bin/dpkg-query","-W","-f=${binary:Package}=${Version}:${db:Status-Status}\n",*names))
            require(_installed_exactly(candidates.versions,status),"signed_apt_version_not_installed")
        final_rule=h.assets.baseline if p.requested_port is None else h.assets.final
        require(all(h.files.read(k)==final_rule[k] for k in MANAGED),"local_managed_file_drift")
        pending=Path("/run/reboot-required").exists()
        require(not after or not pending,"reboot_still_required")
        bbr=h.process.enable_bbr_when_verified() is True
        if s.bbr and not bbr:
            choices=Path("/proc/sys/net/ipv4/tcp_available_congestion_control").read_text().split()
            require("bbr" not in choices,"bbr_supported_but_not_activated")
        return dict(kernel=target,baseline_boot=orig,guard_deadline=guard["due"],owner_vnc=True,positive_ssh=True,
            actual_new_boot=boot if after else None,final_reboot_count=1 if after else 0,
            independent_postboot_verdict=after,reboot_nonce=record[0] if after else None,guard_committed=guard["state"]=="committed",
            packages=dict(signed_sources=True,exact_plan_matched=True,scope_closed=True,security_pending=len(security),
                          other_updates_pending=len(other),
                          kernel_pending_reboot=os.uname().release!=target,reboot_required=pending,kernel_deferred=False),
            network=dict(active_ssh_port=port,outside_key_result="retained22_verified" if port==22 else "new_verified",
                          final_system_socket=True,intended_policy_exact=True,ufw_active=True,
                          no_non_ssh_rules_added=True,fail2ban_active=True,fail2ban_ssh_jail_matches=True,
                          bbr="verified_active" if bbr else ("not_supported" if s.bbr else "skipped"),
                          rollback_completed=False,safety_proof_current=True))
    def rollback_native(self,*,received_port):
        """Conservative ordinary native watchdog readback; never performs rollback.

        First integration recognizes only a same-boot, no-reboot release. An
        existing/uncertain reboot row and alternate stock-only state stay shut.
        """
        from contextlib import closing
        from command_gate import Blocked
        from guest_final_guard import UNIT as FINAL_GUARD
        from guest_observation import GuestObserver
        from watchdog import MANAGED, NAME, RollbackStore
        from watchdog_entry import verify_local_rollback_authority
        b=self.approval.b;s=b.scope;p=s.plan;h=self.h
        require(type(received_port) is int and received_port==22 and self.approval.owner(s),
                "guest_readonly_observer_not_allowed")
        try:
            with h.storage.lock():
                verify_local_rollback_authority(instance=p.server_id,mode=h.assets.mode,
                                                fingerprint=s.admission.host.fingerprint)
                store=h.storage.watchdog
                r=store.read()
                require(r["job"]==p.binding_id and r["state"]=="restored" and
                        type(r["snapshot"]) is dict and 0<len(r["snapshot"])<=len(MANAGED) and
                        set(r["snapshot"])<=MANAGED and type(r["old_firewall_enabled"]) is bool,
                        "rollback_native_terminal_not_verified")
                require(all(h.files.read(k)==RollbackStore.decoded(item)
                            for k,item in r["snapshot"].items()),"rollback_native_snapshot_drift")
                # A nonempty signed command claim (even if no reply reached CONTROL)
                # cannot be treated as terminal here.
                require(type(p.requested_port) is int and p.requested_port!=22,"rollback_keep22_claim_unverified")
                journal=self.executor.journal.state(p.binding_id)
                require(journal is not None and journal[1]=="","rollback_old_guest_claim_pending")
                # The exact per-guest file already passed the protected ledger
                # constructor. Only a read-only query under the writer lock.
                with closing(sqlite3.connect(self.ledger.path.as_uri()+"?mode=ro",uri=True,timeout=2)) as db:
                    require(db.execute("SELECT COUNT(*) FROM reboot").fetchone()==(0,),
                            "rollback_prior_reboot_outcome_unverified")
                orig=h.storage.read_boot(p.binding_id)
                boot=Path("/proc/sys/kernel/random/boot_id").read_text().strip()
                require(type(orig) is str and orig==boot and BOOT.fullmatch(boot),
                        "rollback_boot_unverified")
                for unit in (NAME+".service",FINAL_GUARD+".service"):
                    require(self.cmd(("/usr/bin/systemctl","show","-p","ActiveState","--value",unit))=="inactive",
                            "rollback_guard_not_idle")
                guard_timer=self.cmd(("/usr/bin/systemctl","show","-p","SubState","--value",NAME+".timer"))
                require(guard_timer in ("dead","elapsed"),"rollback_guard_not_idle")
                require(GuestObserver.package_locks_free() is True,"rollback_package_writer_busy")
                require(h.process.verify_ssh_effective({22},h.assets.mode) is True,
                        "rollback_old_ssh_config_unverified")
                ports={int(m.group(1)) for row in self.cmd(("/usr/bin/ss","-H","-ltn")).splitlines()
                       if len(row.split())>=4 and (m:=re.search(r":([0-9]{1,5})$",row.split()[3]))}
                require(22 in ports and (p.requested_port is None or p.requested_port not in ports),
                        "rollback_old_ssh_runtime_unverified")
                ufw=self.cmd(("/usr/sbin/ufw","status")).splitlines()[:1]
                require(ufw==["Status: active" if r["old_firewall_enabled"] else "Status: inactive"] and
                        (not r["old_firewall_enabled"] or
                         h.process.verify_ufw_effective({22},h.assets.sources) is True),
                        "rollback_original_firewall_unverified")
                now=int(self.clock())
                require(self.approval.owner(s),"guest_readonly_observer_not_allowed")
                host=s.admission.host
                return dict(owner=host.owner,instance=host.instance,ip=host.ip,fingerprint=host.fingerprint,
                            scope=b.digest,workflow=p.binding_id,old_port=22,new_port=p.requested_port,
                            at=now,state="restored",observed_ssh_ports=[22],snapshot_verified=True,
                            original_policy_verified=True,native_guard_idle=True,guest_writer_idle=True,
                            baseline_boot=orig,actual_boot=boot,reboot_count=0,reboot_outcome="not_issued")
        except (Blocked,OSError,ValueError,TypeError,KeyError,sqlite3.Error):
            return None

    def dispatch(self,*,phase,received_port):
        b=self.approval.b;s=b.scope
        require(type(phase) is str and phase in STATUS and
                type(received_port) is int and received_port in (22,signed_fields(s)["port"]) and
                self.approval.owner(s),"guest_readonly_observer_not_allowed")
        now=int(self.clock())
        o=dict(signed_fields(s),step=phase,status=STATUS[phase],at=now,observed_port=received_port)
        if phase=="enroll":
            require(received_port==22 and type(self.meta["ssh_identity_sha"]) is str and
                    SHA.fullmatch(self.meta["ssh_identity_sha"]),"enrollment_readonly_proof_unverified")
            return dict(o,ssh_identity=self.meta["ssh_identity_sha"])
        if phase in ("preboot","reboot"):
            return dict(o,**self.final_native(s,phase=="reboot",now,received_port))
        if not self.phase_seen(s,phase):return None
        return o
