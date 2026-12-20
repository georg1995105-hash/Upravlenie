
"""Independent CONTROL readback signer for one admitted fresh VPS, not the command transport."""
import base64,hashlib,hmac,ipaddress,re,secrets,time
from command_gate import verified_workflow_stage
from command_gate import require,Blocked,SHA,verify_envelope
from launcher_scope import demand_active,key_bytes
from fresh_signed_pipeline import signed,signed_fields,WITNESS,FINAL_FIELDS
from reboot_release import AFTER,BOOT,KERNEL,host_fields
from transition import AFTER as STEP_PHASE
from rollback_evidence import signed_from_existing_pinned_route

PHASE={"enroll":"key_verified",**STEP_PHASE,"keep_22_final":"retained22_under_final_policy",
       "preboot":"preboot_verified","reboot":"postboot_verified"}
UINT=re.compile(r"[A-Za-z0-9._:-]{1,100}\Z")

class IndependentWitness:
    """Accept only native facts from a separately pinned read-only SSH identity."""
    def __init__(self,bound,wire,signer,clock,owner_refresh=None):
        require(bound.role=="witness" and hmac.compare_digest(key_bytes(signer.public_key()),key_bytes(bound.keys["witness"]))
                and key_bytes(signer.public_key())!=key_bytes(bound.keys["command"]),
                "witness_not_independent")
        self.b=bound;self.wire=wire;self.signer=signer;self.clock=clock;self.owner_refresh=owner_refresh
    def validate(self,a,raw,selected,now):
        base=signed_fields(self.b.scope)
        keys=set(base)|{"step","status","at","observed_port"}
        if a in ("preboot","reboot"):keys|=FINAL_FIELDS|{"reboot_nonce","guard_committed"}
        if a=="enroll":keys.add("ssh_identity")
        actual_port=base["port"] if selected else 22
        require(type(raw) is dict and set(raw)==keys and all(raw.get(k)==v for k,v in base.items())
                and raw.get("step")==a and raw.get("status")==PHASE[a] and type(raw.get("at")) is int
                and now-12<=raw["at"]<=now+3 and type(raw.get("observed_port")) is int
                and raw["observed_port"]==actual_port,"witness_live_facts_invalid")
        if a=="enroll":
            require(type(raw.get("ssh_identity")) is str and SHA.fullmatch(raw["ssh_identity"]),
                    "witness_enroll_key_unverified")
        if a in ("preboot","reboot"):
            require(type(raw.get("guard_deadline")) is int and ((now+29<raw["guard_deadline"]<=now+600 and raw["guard_committed"] is False) or (a=="reboot" and raw["guard_committed"] is True)) and
                    type(raw.get("kernel")) is str and KERNEL.fullmatch(raw["kernel"]) and
                    type(raw.get("baseline_boot")) is str and BOOT.fullmatch(raw["baseline_boot"]) and
                    raw["owner_vnc"] is True and raw["positive_ssh"] is True,
                    "witness_actual_security_baseline_unverified")
            n=raw["network"];p=raw["packages"]
            require(type(n) is dict and type(p) is dict and n.get("active_ssh_port")==actual_port
              and all(n.get(k) is True for k in ("final_system_socket","intended_policy_exact","ufw_active",
                         "no_non_ssh_rules_added","fail2ban_active","fail2ban_ssh_jail_matches","safety_proof_current"))
              and n.get("rollback_completed") is False and p.get("security_pending")==0 and
              all(p.get(k) is True for k in ("signed_sources","exact_plan_matched","scope_closed")),
              "witness_security_not_ready")
        if a=="reboot":
            require(type(raw["actual_new_boot"]) is str and BOOT.fullmatch(raw["actual_new_boot"]) and
               raw["actual_new_boot"]!=raw["baseline_boot"] and type(raw["final_reboot_count"]) is int and
               raw["final_reboot_count"]==1 and raw["independent_postboot_verdict"] is True
               and type(raw["reboot_nonce"]) is str and UINT.fullmatch(raw["reboot_nonce"]),
               "witness_no_verified_single_reboot")
        return raw
    def dispatch(self,x):
        now=int(self.clock());demand_active(self.b,now)
        if type(x) is dict and x=={"op":"rollback_status","scope":self.b.digest}:
            result=signed_from_existing_pinned_route(self.b,self.signer,self.wire,clock=self.clock)
            return {"status":"pending"} if result is None else result
        require(type(x) is dict and set(x)=={"op","phase","scope"} and x["scope"]==self.b.digest
                and x["op"] in ("control_probe","phase_status"),"witness_wrong_peer_request")
        a=x["phase"];p=self.b.scope.plan
        if x["op"]=="control_probe":
            require(a in ("close_guest_22","finalize") and p.requested_port is not None,"witness_no_candidate")
            source="dual_ssh" if a=="close_guest_22" else "close_guest_22"
            if self.owner_refresh is not None:self.owner_refresh(self.wire,True)
            with verified_workflow_stage(a,"positive_live_6187"):
                evidence=self.wire.facts(source,selected=True)
                if evidence is None:return {"status":"pending"}
                now=int(self.clock());demand_active(self.b,now)
                self.validate(source,evidence,True,now)
            # Signing key is isolated from CONTROL command and guest.
            y=dict(host_fields(self.b.scope.admission.host),job=p.binding_id,action=a,port=p.requested_port,
                  challenge=secrets.token_urlsafe(15),new_tcp_key_login=True,issued=now,expires=now+20)
            raw=signed(self.signer,"vps-control-ssh-proof-v1",y)
        else:
            require(type(a) is str and a in PHASE,"witness_wrong_peer_request")
            chosen=a in ("close_guest_22","finalize","preboot","reboot")
            try:
                if self.owner_refresh is not None:self.owner_refresh(self.wire,chosen)
                f=self.wire.facts(a,selected=chosen)
            except (Blocked,OSError):
                if a=="reboot":return {"status":"pending"}
                raise
            if f is None:return {"status":"pending"}
            now=int(self.clock());demand_active(self.b,now)
            if a in ("close_guest_22","finalize","preboot","reboot"):
                mark={"close_guest_22":"old22_closed_evidence","finalize":"post_close_new_6187",
                      "preboot":"preboot_receipt","reboot":"fresh_pinned_postboot"}[a]
                with verified_workflow_stage(a,mark):
                    v=self.validate(a,f,chosen,now)
            else:
                v=self.validate(a,f,chosen,now)
            fields=dict(v);fields.pop("observed_port",None)
            nonce=fields.pop("reboot_nonce",None);fields.pop("guard_committed",None);fields["at"]=now
            raw=signed(self.signer,WITNESS,fields)
            if a=="apply_packages" and self.b.scope.stock_keep22 and p.requested_port is not None:
                # This same pinned physical route was just validated at old 22. Publish only its signed receipt.
                require(chosen is False and v["observed_port"]==22,"stock_old22_handoff_witness_wrong_port")
                self.wire.publish(WITNESS,raw,selected=False)
            if a=="preboot":
                self.wire.publish(WITNESS,raw,selected=True)
            if a=="reboot":
                anticipated=dict(host_fields(self.b.scope.admission.host),job=p.binding_id,
                     owner_epoch=self.b.scope.owner_epoch,prior_boot=v["baseline_boot"],
                     port=v["observed_port"],expected_kernel=v["kernel"],rollback_guard_deadline=v["guard_deadline"],
                     nonce=nonce,new_boot=v["actual_new_boot"],running_kernel=v["kernel"],observed=now,
                     fresh_pinned_ssh=True,ufw_verified=True,fail2ban_verified=True,supported_bbr_checked=True,packages_verified=True)
                self.wire.publish(AFTER,signed(self.signer,AFTER,anticipated),selected=True)
                self.wire.publish(WITNESS,raw,selected=True)
                # Receipt is useful only after actual guest validates occupied boot and durable guard commit.
                with verified_workflow_stage('postboot','commit_watchdog_after_verified_boot'):
                    returned=self.wire.checked_postboot(raw,selected=True)
                    require(type(returned) is bytes and hmac.compare_digest(returned,raw),"witness_guest_reboot_not_committed")
        return {"status":"witness","b64":base64.b64encode(raw).decode("ascii")}

class PostbootReadback:
    """A single pinned SSH read can outlast the API. Only retain a confirmed, signed receipt.

    This wrapper lives in the independent witness process. The worker must still
    contact the authorised peer, check the current owner and verify the original
    signature, scope, timestamp, boot IDs and reboot expectation on each request.
    The local socket server serialises dispatches. Only the background thread
    performs postboot SSH work. A result is never retimestamped.
    """
    def __init__(self,witness,executor):
        self.witness=witness
        self.executor=executor
        self.future=None
        self.last=None

    def _read(self):
        w=self.witness
        try:
            result=w.dispatch({"op":"phase_status","scope":w.b.digest,"phase":"reboot"})
            if result.get("status")!="witness":return None
            raw=base64.b64decode(result["b64"],validate=True)
            data=verify_envelope(raw,w.b.keys["witness"],WITNESS)
            require(data["step"]=="reboot" and data["status"]=="postboot_verified"
                    and type(data["at"]) is int,"witness_no_verified_single_reboot")
            return data["at"],result
        except (Blocked,OSError,ValueError,TypeError,KeyError):
            return None

    def dispatch(self,x):
        w=self.witness
        if x!={"op":"phase_status","scope":w.b.digest,"phase":"reboot"}:
            return w.dispatch(x)
        now=int(w.clock())
        demand_active(w.b,now)
        if self.future is not None and self.future.done():
            finished,self.future=self.future,None
            self.last=None
            self.last=finished.result()
        if self.last is not None and not 0<=now-self.last[0]<=20:
            self.last=None
        if self.future is None and (self.last is None or now-self.last[0]>=4):
            self.future=self.executor.submit(self._read)
        return self.last[1] if self.last is not None else {"status":"pending"}
