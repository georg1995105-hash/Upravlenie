
"""Exact scoped CONTROL transport service. Installs nothing and starts only by signed local approval."""
if __name__=="__main__":
    import sys
    from pathlib import Path
    p=Path(__file__).resolve().parent
    if p!=Path("/usr/local/libexec/upravlenie-vps"):raise SystemExit(2)
    sys.path.insert(0,str(p))

import base64,grp,json,os,time
from pathlib import Path
from command_gate import require,Blocked,accept_ticket,verify_envelope
from launcher_scope import load,demand_active
from launcher_unix import serve,nonroot_sandbox
from reboot_release import ISSUE
from fresh_signed_pipeline import signed_fields
from pinned_guest_transport import Endpoint,FixedPinnedGuestChannel

SOCK=Path("/run/upravlenie-vps-transport/transport.sock")
ROOT=Path("/etc/upravlenie-vps")
DATA=Path("/var/lib/upravlenie-vps-transport/peer")

def data64(s):
    require(type(s) is str and 0<len(s)<=22000,"invalid_transport_request")
    try:x=base64.b64decode(s,validate=True)
    except ValueError:raise Blocked("invalid_transport_request") from None
    require(0<len(x)<=16384,"invalid_transport_request")
    return x

class TransportPeer:
    def __init__(self,bound,channel,clock):
        require(bound.role=="transport","transport_role_required")
        self.bound=bound;self.channel=channel;self.clock=clock
    def dispatch(self,x):
        now=int(self.clock());demand_active(self.bound,now)
        require(type(x) is dict and type(x.get("op")) is str and type(x.get("phase")) is str and
                isinstance(x.get("scope"),str) and x["scope"]==self.bound.digest,"transport_scope_changed")
        op,phase=x["op"],x["phase"];b=self.bound
        require(op in ("observe","step","keep22","reboot"),"invalid_transport_request")
        keys={"scope","op","phase"}
        if op!="observe":keys.add("wire")
        if op=="step" and phase in ("close_guest_22","finalize"):keys.add("proof")
        require(set(x)==keys,"invalid_transport_request")
        w=data64(x["wire"]) if "wire" in x else None
        proof=data64(x["proof"]) if "proof" in x else None
        p=b.scope.plan
        if op=="step":
            require(p.requested_port is not None,"crossed_keep22_transport")
            t=accept_ticket(w,b.keys["command"],b.scope.admission,now=now)
            require(t.job==p.binding_id and t.action==phase and t.port==p.requested_port and t.bbr==b.scope.bbr,
                    "transport_action_or_host_mismatch")
        if op in ("keep22","reboot"):
            y=verify_envelope(w,b.keys["command"],"vps-fresh-keep22-step-v1" if op=="keep22" else ISSUE)
            fixed=(dict(signed_fields(b.scope),action=phase) if op=="keep22" else {
              "owner":b.scope.admission.host.owner,"instance":p.server_id,"ip":p.ip,
              "fingerprint":b.scope.admission.host.fingerprint,"job":p.binding_id,
              "owner_epoch":b.scope.owner_epoch,"port":22 if p.requested_port is None else p.requested_port})
            require(all(y.get(k)==v for k,v in fixed.items()) and type(y.get("issued")) is int
                and type(y.get("expires")) is int and y["issued"]<=now<y["expires"]<=now+90,
                "transport_action_or_host_mismatch")
            require((op!="keep22" or p.requested_port is None) and (op!="reboot" or phase=="reboot"),
                    "transport_action_or_host_mismatch")
        chosen=phase in ("close_guest_22","finalize","preboot","reboot")
        data=self.channel.frame(op,phase,wire=w,proof=proof,use_chosen=chosen,timeout=24)
        if data is None:return {"status":"pending"}
        return {"status":"witness","b64":base64.b64encode(data).decode("ascii")}

def main():
    nonroot_sandbox(no_network=False)
    b=load(ROOT,"transport")
    require(os.geteuid()==b.peers["transport"],"transport_runtime_uid_mismatch")
    p=b.scope.plan;h=b.scope.admission.host
    a=Endpoint(p.ip,22,"phantom-prep",h.fingerprint,DATA/"identity",DATA/"known-22")
    selected=p.requested_port if p.requested_port is not None else 22
    c=Endpoint(p.ip,selected,"phantom-prep",h.fingerprint,DATA/"identity",DATA/("known-"+str(selected)))
    peer=TransportPeer(b,FixedPinnedGuestChannel(a,c,approved_ip=p.ip,approved_sha=h.fingerprint,reviewed=True),time.time)
    serve(SOCK,b.peers["worker"],peer.dispatch,group=grp.getgrnam("upravlenie-vps-worker").gr_gid,reviewed=True)

def witness_main():
    nonroot_sandbox(no_network=False)
    b=load(ROOT,"witness")
    require(os.geteuid()==b.peers["witness"],"witness_runtime_uid_mismatch")
    from launcher_scope import read_protected,key_bytes
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from independent_witness import IndependentWitness, PostbootReadback
    from concurrent.futures import ThreadPoolExecutor
    from observer_channel import ReadOnlyRoute
    import hmac
    p=b.scope.plan;h=b.scope.admission.host
    data=Path("/var/lib/upravlenie-vps-witness")
    raw=read_protected(data/"observer.key",uid=os.geteuid(),modes=(0o600,),limit=32)
    require(len(raw)==32,"witness_untrusted_local_signer")
    signer=Ed25519PrivateKey.from_private_bytes(raw)
    require(hmac.compare_digest(key_bytes(signer.public_key()),key_bytes(b.keys["witness"])),
            "witness_untrusted_local_signer")
    c=data/"peer"
    a=Endpoint(p.ip,22,"phantom-prep-observe",h.fingerprint,c/"identity",c/"known-22")
    sel=p.requested_port if p.requested_port is not None else 22
    e=Endpoint(p.ip,sel,"phantom-prep-observe",h.fingerprint,c/"identity",c/("known-"+str(sel)))
    from launcher_unix import ask
    from owner_epoch_workflow import KIND
    from owner_lease_issuer import GUEST_KIND
    def renew_owner(wire,selected):
        x=ask(Path("/run/upravlenie-vps-lease/issuer.sock"),b.peers["lease_issuer"],
              {"op":"owner_lease","scope":b.digest},timeout=4)
        require(set(x)=={"status","lease","current"} and x["status"]=="verified","owner_lease_issuer_unavailable")
        wire.publish(KIND,data64(x["lease"]),selected=selected)
        wire.publish(GUEST_KIND,data64(x["current"]),selected=selected)
    w=IndependentWitness(b,ReadOnlyRoute(a,e,independent=True,reviewed=True),signer,time.time,owner_refresh=renew_owner)
    with ThreadPoolExecutor(max_workers=1) as executor:
        readback=PostbootReadback(w,executor)
        serve(Path("/run/upravlenie-vps-witness/witness.sock"),b.peers["worker"],readback.dispatch,
              group=grp.getgrnam("upravlenie-vps-worker").gr_gid,reviewed=True)

if __name__=="__main__":
    try:
        if sys.argv[1:]==["--independent-witness"]:witness_main()
        elif not sys.argv[1:]:main()
        else:raise Blocked("unsupported_launcher_mode")
    except Exception:raise SystemExit("VPS_TRANSPORT_CLOSED")
