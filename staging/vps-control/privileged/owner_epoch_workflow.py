"""Configuration-only owner epoch binding for the existing fixed VPS worker.

No private keys, app requests, database credentials or network operations enter this module.
A production caller still needs a peer-verified read-only broker for current owner state.
"""
from __future__ import annotations
from dataclasses import dataclass
import hmac
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from command_gate import (Admission, Blocked, SHA, TOKEN, accept_grant, require,
                          verify_envelope)
from owner_vps_workflow import TrustedPlan, new_input

KIND="vps-owner-epoch-lease-v1"

@dataclass(frozen=True)
class OwnerEpoch:
    # Derived by the already-authorized owner broker; never an app-supplied label.
    key_sha256: str
    generation: str

def valid_owner(x):
    return type(x) is OwnerEpoch and type(x.key_sha256) is str and bool(SHA.fullmatch(x.key_sha256)) \
        and type(x.generation) is str and bool(TOKEN.fullmatch(x.generation))

def verify_owner_epoch_lease(raw,verify_key,owner,admission,*,now,ip,new_port):
    require(valid_owner(owner) and type(admission) is Admission and type(now) is int,
            "owner_epoch_unverified")
    requested_ip,requested_port=new_input(ip,new_port)
    body=verify_envelope(raw,verify_key,KIND)
    require(set(body)=={"owner_key","generation","instance","ip","fingerprint","workflow","grant",
                       "owner","old_port","new_port","issued","expires"},"invalid_owner_lease")
    require(type(body["owner_key"]) is str and SHA.fullmatch(body["owner_key"])
            and hmac.compare_digest(body["owner_key"],owner.key_sha256)
            and body["generation"]==owner.generation,"owner_epoch_revoked")
    require(type(body["issued"]) is int and type(body["expires"]) is int
            and body["issued"]<=now<body["expires"]<=admission.expires
            and 0<body["expires"]-body["issued"]<=300,"owner_lease_expired")
    h=admission.host
    require(type(body["old_port"]) is int and body["old_port"]==22
            and (body["new_port"] is None or type(body["new_port"]) is int)
            and body["new_port"]==requested_port and body["ip"]==requested_ip
            and (body["owner"],body["instance"],body["ip"],body["fingerprint"],body["grant"])
             ==(h.owner,h.instance,h.ip,h.fingerprint,admission.grant),
            "owner_lease_host_or_port_mismatch")
    require(type(body["workflow"]) is str and TOKEN.fullmatch(body["workflow"]),"invalid_owner_lease")
    return TrustedPlan(body["workflow"],h.instance,h.ip,22,body["new_port"])

class OwnerEpochWorkflowSource:
    """Configured narrow source; rechecks revocation/host/TTL on every issue and retry."""

    def __init__(self, *, owner_now, enrollment_now, lease_now, admission_public,
                 epoch_lease_public, freshness, clock, reviewed=False):
        require(reviewed is True,"owner_epoch_source_disabled")
        require(isinstance(admission_public,Ed25519PublicKey) and isinstance(epoch_lease_public,Ed25519PublicKey)
                and admission_public.public_bytes(Encoding.Raw,PublicFormat.Raw)!=epoch_lease_public.public_bytes(Encoding.Raw,PublicFormat.Raw),
                "owner_lease_authorities_not_independent")
        # Callbacks come only from an approved local assembly: protected signed files,
        # explicit verified owner scope, current epoch via fixed non-root broker.
        self.owner_now=owner_now
        self.enrollment_now=enrollment_now
        self.lease_now=lease_now
        self.admission_public=admission_public
        self.epoch_lease_public=epoch_lease_public
        self.freshness=freshness
        self.clock=clock

    def read_exact_verified_local_plan(self, ip, initial, desired):
        if type(initial) is not int or initial!=22:return None
        try:
            ip,desired=new_input(ip,desired)
            op=self.owner_now()
            signature=self.enrollment_now(ip)
            permit=self.lease_now(ip)
            now=int(self.clock())
            a=accept_grant(signature,self.admission_public,now=now)
            return verify_owner_epoch_lease(permit,self.epoch_lease_public,op,a,
                                            now=now,ip=ip,new_port=desired)
        except (Blocked,OSError,ValueError,TypeError):
            return None

    def fresh_unique(self,plan):
        return type(plan) is TrustedPlan and self.read_exact_verified_local_plan(plan.ip,22,plan.requested_port)==plan \
            and self.freshness(plan,mode="fresh") is True

    def still_reserved_exclusively(self,plan):
        return type(plan) is TrustedPlan and self.read_exact_verified_local_plan(plan.ip,22,plan.requested_port)==plan \
            and self.freshness(plan,mode="exclusive") is True

    def assert_before_signing_guest_phase(self,plan):
        require(self.still_reserved_exclusively(plan),"owner_lease_revoked_or_expired")
