
"""Signed, detached preparation pipeline. Deployment of transport/proof authorities is separate."""
from dataclasses import dataclass
from contextlib import contextmanager,closing
import base64,hashlib,hmac,os,secrets,sqlite3,stat
from pathlib import Path
from command_gate import Admission,Blocked,TOKEN,require,verify_envelope,_canonical
from owner_vps_workflow import TrustedPlan
from prep_release_contract import ApprovedPreparation,PackageObservation,NetworkObservation,grade
from reboot_release import (BOOT,KERNEL,FinalPreparation,ISSUE,host_fields)
from transition import AFTER

ACTIONS=("inspect","plan","arm","apply_packages","dual_ssh","close_guest_22","finalize","reboot")
WITNESS="vps-fresh-worker-step-witness-v1"
INTENT_TTL=120
FINAL_FIELDS={"kernel","baseline_boot","guard_deadline","owner_vnc","positive_ssh",
   "packages","network","actual_new_boot","final_reboot_count","independent_postboot_verdict"}

@dataclass(frozen=True)
class FreshScope:
    plan: TrustedPlan
    admission: Admission
    owner_epoch: str
    bbr: bool
    approval_digest: str
    stock_keep22: str=""

def valid(s):
    p=s.plan;h=s.admission.host
    return type(s) is FreshScope and type(p) is TrustedPlan and type(s.admission) is Admission and \
        (p.server_id,p.ip,p.initial_port)==(h.instance,h.ip,22) and \
        ((type(p.requested_port) is int and 1024<=p.requested_port<=65535 and p.requested_port!=2222)
         or p.requested_port is None) and type(s.owner_epoch) is str and TOKEN.fullmatch(s.owner_epoch) and \
        type(s.bbr) is bool and type(s.approval_digest) is str and len(s.approval_digest)==64 and \
        all(x in "0123456789abcdef" for x in s.approval_digest) and \
        type(s.stock_keep22) is str and (not s.stock_keep22 or \
        len(s.stock_keep22)==64 and all(x in "0123456789abcdef" for x in s.stock_keep22))

def signed_fields(s):
    body=dict(host_fields(s.admission.host),job=s.plan.binding_id,owner_epoch=s.owner_epoch,
              port=22 if s.plan.requested_port is None else s.plan.requested_port,
              bbr=s.bbr,approval_digest=s.approval_digest)
    if s.stock_keep22:body["stock_keep22"]=s.stock_keep22
    return body

def signed(k,kind,body):
    x=dict(kind=kind,body=body)
    x["sig"]=base64.b64encode(k.sign(_canonical(x))).decode("ascii")
    return _canonical(x)

class FreshSignedPipeline:
    """Independent signed read-backs drive transitions, never command ACKs or timers alone."""
    def __init__(self,path,*,scope,owner_source,command_signer,witness_key,probe,transport,clock,reviewed=False):
        from cryptography.hazmat.primitives.serialization import Encoding,PublicFormat
        require(reviewed is True and type(scope) is FreshScope and valid(scope),"unapproved_fresh_pipeline")
        require(command_signer.public_key().public_bytes(Encoding.Raw,PublicFormat.Raw)!=
                witness_key.public_bytes(Encoding.Raw,PublicFormat.Raw),"witness_not_independent_of_command")
        p=Path(path);sd=p.parent.lstat()
        require(stat.S_ISDIR(sd.st_mode) and not sd.st_mode&0o077 and sd.st_uid==os.geteuid(),"unprotected_fresh_queue")
        fd=os.open(p,os.O_NOFOLLOW|os.O_CREAT|os.O_RDWR,0o600)
        try:
            st=os.fstat(fd)
            require(stat.S_ISREG(st.st_mode) and not st.st_mode&0o077 and st.st_uid==os.geteuid() and st.st_nlink==1,
                    "unprotected_fresh_queue")
        finally:os.close(fd)
        self.path=p;self.scope=scope;self.owner=owner_source;self.command=command_signer
        self.witness=witness_key;self.probe=probe;self.transport=transport;self.clock=clock
        self.steps=ACTIONS if scope.plan.requested_port is not None else (
            "inspect","plan","arm","apply_packages","keep_22_final","reboot")
        self.base=signed_fields(scope)
        self.digest=hashlib.sha256(_canonical(self.base)).hexdigest()
        with self.db() as d:
            d.executescript("""CREATE TABLE IF NOT EXISTS fresh_prepare(
                  job TEXT PRIMARY KEY,instance TEXT NOT NULL UNIQUE,ip TEXT NOT NULL UNIQUE,
                  bound TEXT NOT NULL,step INTEGER NOT NULL,state TEXT NOT NULL,
                  claimed INTEGER NOT NULL,reason TEXT NOT NULL);
                  CREATE TABLE IF NOT EXISTS fresh_enrollment(
                  job TEXT PRIMARY KEY,instance TEXT NOT NULL UNIQUE,ip TEXT NOT NULL UNIQUE,
                  port INTEGER NOT NULL CHECK(port=22), host_sha TEXT NOT NULL, ssh_identity TEXT NOT NULL,
                  bound TEXT NOT NULL,observed INTEGER NOT NULL);
                  CREATE TABLE IF NOT EXISTS fresh_reboot_expectation(
                  job TEXT PRIMARY KEY,baseline_boot TEXT NOT NULL,kernel TEXT NOT NULL,guard_deadline INTEGER NOT NULL);""")
    @contextmanager
    def db(self):
        with closing(sqlite3.connect(self.path,timeout=2,isolation_level="IMMEDIATE")) as x:
            x.execute("PRAGMA synchronous=FULL")
            with x:yield x
    def verifier_now(self):
        self.owner.assert_before_signing_guest_phase(self.scope.plan)
    def evidence(self,action,status):
        raw=self.transport.observe(self.scope,action)
        if raw is None:return None
        b=verify_envelope(raw,self.witness,WITNESS)
        now=int(self.clock())
        extra=FINAL_FIELDS if action in ("reboot","preboot") else ({"ssh_identity"} if action=="enroll" else set())
        require(set(b)==set(self.base)|{"step","status","at"}|extra and all(b[k]==v for k,v in self.base.items())
                and b["step"]==action and b["status"]==status and type(b["at"]) is int and b["at"]<=now<=b["at"]+30,
                "fresh_phase_witness_invalid")
        return b
    def mark_enrolled(self):
        """Read-only ordinary enrollment with durable register; no caller-supplied host fields."""
        self.verifier_now()
        b=self.evidence("enroll","key_verified")
        require(b is not None and type(b["ssh_identity"]) is str and len(b["ssh_identity"])==64
            and all(x in "0123456789abcdef" for x in b["ssh_identity"]),"fresh_enrollment_unverified")
        p=self.scope.plan
        with self.db() as d:
            d.execute("BEGIN IMMEDIATE")
            rows=d.execute("SELECT job,instance,ip,port,host_sha,ssh_identity,bound FROM fresh_enrollment WHERE job=? OR instance=? OR ip=?",
                          (p.binding_id,p.server_id,p.ip)).fetchall()
            e=(p.binding_id,p.server_id,p.ip,22,self.scope.admission.host.fingerprint,b["ssh_identity"],self.digest)
            if rows:
                require(rows==[e],"fresh_enrollment_conflict")
                return False
            d.execute("INSERT INTO fresh_enrollment VALUES(?,?,?,?,?,?,?,?)",(*e,b["at"]))
        return True
    def create(self):
        self.verifier_now()
        p=self.scope.plan
        with self.db() as d:
            d.execute("BEGIN IMMEDIATE")
            require(d.execute("SELECT bound FROM fresh_enrollment WHERE job=? AND instance=? AND ip=?",
                              (p.binding_id,p.server_id,p.ip)).fetchone()==(self.digest,),"fresh_enrollment_missing")
            old=d.execute("SELECT job,instance,ip,bound FROM fresh_prepare WHERE job=? OR instance=? OR ip=?",
                         (p.binding_id,p.server_id,p.ip)).fetchall()
            e=(p.binding_id,p.server_id,p.ip,self.digest)
            if old:
                require(old==[e],"fresh_preparation_conflict")
                return False
            d.execute("INSERT INTO fresh_prepare VALUES(?,?,?,?,0,'pending',0,'')",e)
        return True
    def record(self):
        with self.db() as d:
            return d.execute("SELECT step,state,claimed,reason FROM fresh_prepare WHERE job=? AND bound=?",
                             (self.scope.plan.binding_id,self.digest)).fetchone()
    def commit(self,row,step,state,claimed=0,reason="",preboot=None):
        with self.db() as x:
            updated=x.execute("""UPDATE fresh_prepare SET step=?,state=?,claimed=?,reason=?
                       WHERE job=? AND bound=? AND step=? AND state=? AND claimed=? AND reason=?""",
                (step,state,claimed,reason,self.scope.plan.binding_id,self.digest,*row)).rowcount==1
            if updated and preboot is not None:
                x.execute("INSERT INTO fresh_reboot_expectation VALUES(?,?,?,?)",
                     (self.scope.plan.binding_id,preboot["baseline_boot"],preboot["kernel"],preboot["guard_deadline"]))
            return updated
    def promised_reboot(self):
        with self.db() as x:
            return x.execute("SELECT baseline_boot,kernel,guard_deadline FROM fresh_reboot_expectation WHERE job=?",
                             (self.scope.plan.binding_id,)).fetchone()
    def evaluate_final(self,b,*,after):
        require(type(b["kernel"]) is str and KERNEL.fullmatch(b["kernel"]) and type(b["baseline_boot"]) is str and
           BOOT.fullmatch(b["baseline_boot"]) and type(b["guard_deadline"]) is int and b["owner_vnc"] is True
           and b["positive_ssh"] is True and type(b["packages"]) is dict and type(b["network"]) is dict,
           "final_readiness_not_verified")
        pkgs=PackageObservation(**b["packages"])
        net=NetworkObservation(host=self.scope.admission.host,job=self.scope.plan.binding_id,**b["network"])
        plan=ApprovedPreparation(self.scope.admission.host,self.scope.plan.binding_id,self.scope.plan.requested_port)
        verdict=grade(plan,pkgs,net,proof_verified=True)
        allowed=("prepared",) if after else ("prepared","prepared_restart_pending")
        require(verdict["state"] in allowed,"final_readiness_incomplete")
        if after:
            require(type(b["actual_new_boot"]) is str and BOOT.fullmatch(b["actual_new_boot"])
                and b["actual_new_boot"]!=b["baseline_boot"] and type(b["final_reboot_count"]) is int
                and b["final_reboot_count"]==1 and b["independent_postboot_verdict"] is True and
                self.promised_reboot()==(b["baseline_boot"],b["kernel"],b["guard_deadline"]),"postboot_not_fresh")
        else:
            require(b["actual_new_boot"] is None and type(b["final_reboot_count"]) is int and b["final_reboot_count"]==0 and
                    b["independent_postboot_verdict"] is False,"unclaimed_reboot_state_not_verified")
        return verdict
    def dispatch(self,action,prior,now):
        self.verifier_now()
        nonce=secrets.token_urlsafe(15)
        h=host_fields(self.scope.admission.host);p=self.scope.plan
        if action=="reboot":
            require(prior is not None,"preboot_evidence_missing")
            self.evaluate_final(prior,after=False)
            f=FinalPreparation(self.scope.admission.host,p.binding_id,self.scope.owner_epoch,
              prior["baseline_boot"],self.base["port"],prior["kernel"],True,True,True,True,True,True,True,True,prior["guard_deadline"])
            x=signed(self.command,ISSUE,dict(h,job=f.job,owner_epoch=f.owner_epoch,prior_boot=f.prior_boot,port=f.port,
                 expected_kernel=f.installed_target_kernel,rollback_guard_deadline=f.rollback_guard_deadline,
                 nonce=nonce,issued=now,expires=now+50))
            return self.transport.send_final_reboot(self.scope,x,f)
        if p.requested_port is None:
            # Distinct signed transport; never send port 22 through cutover capability.
            x=signed(self.command,"vps-fresh-keep22-step-v1",dict(self.base,action=action,nonce=nonce,issued=now,expires=now+50))
            return self.transport.send_fixed_retention(self.scope,action,x)
        proof=None
        if action in ("close_guest_22","finalize"):
            proof=self.probe(self.scope,action,now)
            require(type(proof) is bytes,"distinct_positive_new_port_probe_required")
        x=signed(self.command,"vps-prep-command-v1",dict(h,job=p.binding_id,action=action,nonce=nonce,
            port=p.requested_port,bbr=self.scope.bbr,issued=now,expires=now+50,grant=self.scope.admission.grant,
            probe_digest=None if proof is None else hashlib.sha256(proof).hexdigest()))
        return self.transport.send_signed_guest_step(self.scope,x,proof)
    @staticmethod
    def awaiting_late_evidence(row):
        return row is not None and row[1]=="review" and row[2]>0 and \
            row[3] in ("previous_result_unknown","temporary_unavailable")

    def step_once(self):
        row=self.record()
        if row is None or row[1] in ("done","blocked"):return False
        index,state,claimed,_=row
        reviewing=state=="review"
        if reviewing and not self.awaiting_late_evidence(row):return False
        now=int(self.clock())
        action=self.steps[index]
        try:
            self.verifier_now()
            status=AFTER.get(action,{"reboot":"postboot_verified","keep_22_final":"retained22_under_final_policy"}.get(action))
            if state=="sent" or reviewing:
                b=self.evidence(action,status)
                if b is None:
                    if reviewing:return False
                    # Reboot may take longer than any individual command authentication.
                    wait={"reboot":480,"apply_packages":240,"plan":180}.get(action,INTENT_TTL)
                    if now<=claimed+wait:return False
                    return self.commit(row,index,"review",claimed=claimed,reason="previous_result_unknown")
                require(b["at"]>=claimed,"post_action_witness_predates_claim")
                if action=="reboot":self.evaluate_final(b,after=True)
                return self.commit(row,index+1,"done" if action=="reboot" else "pending")
            prior=self.evidence("preboot","preboot_verified") if action=="reboot" else None
            if action=="reboot":
                if prior is None:return False
                self.evaluate_final(prior,after=False)
                require(420<=prior["guard_deadline"]-now<=600,"persistent_reboot_guard_missing")
            if not self.commit(row,index,"sent",claimed=now,preboot=prior):return False
            try:self.dispatch(action,prior,now)
            except (Blocked,OSError,ValueError,TypeError):
                # Retain exactly one in-flight claim for unsolicited independent evidence.
                pass
            return True
        except (Blocked,OSError,ValueError,TypeError):
            if reviewing:return False
            return self.commit(row,index,"review",claimed=claimed,reason="temporary_unavailable")
    def actual_report(self):
        row=self.record();p=self.scope.plan
        identity=dict(id=p.server_id,workflow=p.binding_id)
        if row is None:return None
        if row[1]=="done":
            try:
                self.verifier_now()
                b=self.evidence("reboot","postboot_verified")
                require(b is not None,"postboot_current_evidence_missing")
                verdict=self.evaluate_final(b,after=True)
            except (Blocked,OSError,ValueError,TypeError):
                return dict(identity,state="refused",reason="temporary_unavailable")
            return dict(identity,state="prepared",phase="final_check",ssh=verdict["ssh"],port=verdict["port"])
        # A claimed step with an unknown ACK remains in flight, not a terminal refusal.
        # The app projection still exposes review while this reads independent evidence.
        if self.awaiting_late_evidence(row):return dict(identity,state="running")
        if row[1] in ("review","blocked"):return dict(identity,state="refused",reason=row[3] or "temporary_unavailable")
        return dict(identity,state="running")


class FreshOwnerAdapter:
    """Stage assembly for the existing mobile workflow, not an external entry point."""
    def __init__(self,pipeline):
        self.pipeline=pipeline
    def lookup_trusted_plan(self,ip,initial,desired):
        want=self.pipeline.scope.plan
        p=self.pipeline.owner.read_exact_verified_local_plan(ip,initial,desired)
        return p if p==want else None
    def is_reserved_fresh(self,plan):
        with self.pipeline.db() as d:
            n=d.execute("SELECT 1 FROM fresh_enrollment WHERE instance=? OR ip=? OR job=?",
                        (plan.server_id,plan.ip,plan.binding_id)).fetchone()
        return n is None and self.pipeline.owner.fresh_unique(plan) is True
    def supports_retaining22(self,plan):
        return plan==self.pipeline.scope.plan and plan.requested_port is None and \
            self.pipeline.transport.supports_verified_retention(self.pipeline.scope) is True
    def observe(self,plan,phase):
        if self.lookup_trusted_plan(plan.ip,22,plan.requested_port)!=plan:
            return dict(id=plan.server_id,workflow=plan.binding_id,state="refused",reason="authorization_changed")
        if phase=="prepare":return self.pipeline.actual_report()
        if phase!="enroll":raise ValueError("unexpected_phase")
        with self.pipeline.db() as d:
            row=d.execute("SELECT bound FROM fresh_enrollment WHERE job=? AND instance=? AND ip=?",
                          (plan.binding_id,plan.server_id,plan.ip)).fetchone()
        if row==(self.pipeline.digest,):return dict(id=plan.server_id,workflow=plan.binding_id,state="registered")
        return None
    def submit_stage(self,plan,phase):
        require(self.lookup_trusted_plan(plan.ip,22,plan.requested_port)==plan,"unknown_fresh_host")
        if phase=="enroll":return self.pipeline.mark_enrolled()
        if phase=="prepare":return self.pipeline.create()
        raise Blocked("unsupported_fresh_phase")

class FreshOwnerProjection:
    """Filter historical READY from both GET and a repeated POST after its witness becomes stale."""
    def __init__(self,workflow,adapter):
        self.flow=workflow;self.adapter=adapter
    def _checked(self,row):
        if row.get("stage")=="prepare" and row.get("state") in ("queued","active"):
            pipeline=self.adapter.pipeline
            if row.get("id")==pipeline.scope.plan.binding_id:
                durable=pipeline.record()
                if pipeline.awaiting_late_evidence(durable):
                    return dict(row,state="review",reason=durable[3])
        if row.get("state")!="ready":return row
        report=self.adapter.pipeline.actual_report()
        if type(report) is dict and report.get("state")=="prepared" and report.get("workflow")==row.get("id"):
            return row
        safe=dict(row,stage="prepare",state="review",reason="temporary_unavailable")
        safe.pop("serverId",None)
        return safe
    def start(self,*args):return self._checked(self.flow.start(*args))
    def statuses(self):return [self._checked(x) for x in self.flow.statuses()]
