"""Private, feature-gated adapter for fixed owner-only VPS actions."""
import ipaddress
import json
import os
import re
import socket
import stat
import struct
import sys
from pathlib import Path

SELECT_ID = re.compile(r"[A-Za-z0-9._:-]{1,100}\Z")
COMMANDS = {"vpsStatus": "GET", "vpsEnroll": "POST", "vpsPrepare": "POST", "vpsInstallNode": "POST", "vpsWorkflowStatus": "GET", "vpsStartWorkflow": "POST", "vpsRetryWorkflow": "POST"}
PUBLIC_PREP_COMMANDS = frozenset({"vpsWorkflowStatus","vpsStartWorkflow"})
# Retry wiring is staged only: do not expose it on the live BFF or public peer
# until the existing signed authority and same-slot transaction are attached.
STATES = frozenset({
    "registered", "already_registered", "host_not_verified", "first_contact_required",
    "queued", "running", "prepared", "prepared_restart_pending", "refused",
    "stopped_before_changes", "network_rolled_back", "recovery_required",
})
REASONS = frozenset({
    "host_not_verified", "first_contact_required", "ambiguous_trust", "ssh_not_verified",
    "provider_firewall_unknown", "independent_ssh_not_verified", "identity_changed",
    "recovery_not_verified", "insufficient_disk", "not_a_fresh_machine",
    "unsupported_linux_baseline", "unsupported_ssh_ports", "unverified_apt_plan",
    "already_started_or_finished", "prepare_not_wired", "adapter_failed", "conflict",
})
PHASES = frozenset({"queued","preflight","backup","packages","dual_ssh","new_ssh","cutover","final_check"})
SSH_STATES = frozenset({"unknown","old_verified","new_verified","unverified"})
LIMIT = 16_384


NODE_STATES=frozenset({"queued","running","waiting","connected","stopped","refused","review"})
NODE_REASONS=frozenset({
    "prepare_first","binding_required","isolated_profile_required","panel_not_confirmed",
    "release_not_verified","firewall_not_verified","runtime_not_approved","local_health_failed",
    "unexpected_panel_identity","policy_changed","mutation_result_unknown","rollback_not_verified",
    "adapter_or_concurrent_change","adapter_failed","confirmation_required","panel_conflict",
    "foreign_container","final_health_failed","job_in_progress_or_interrupted",
})

class VpsUnavailable(Exception):
    pass


def data_ip(v):
    if type(v) is not str or len(v) > 46 or "%" in v:
        raise ValueError("invalid_address")
    ip = ipaddress.ip_address(v.strip())
    if not ip.is_global or ip.is_multicast or getattr(ip, "ipv4_mapped", None):
        raise ValueError("invalid_address")
    return str(ip)


def valid_port(value, *, new=False):
    if type(value) is not int or not (1024 if new else 1) <= value <= 65535 or (new and value == 2222):
        raise ValueError("invalid_port")
    return value


def request_body(op, params):
    if type(params) is not dict:
        raise ValueError("invalid_args")
    if op == "vpsStatus" and not params:
        return {}
    if op == "vpsEnroll" and set(params) <= {"ip", "port"} and "ip" in params:
        out = {"ip": data_ip(params["ip"])}
        if params.get("port") is not None:
            out["port"] = valid_port(params["port"])
        return out
    if op == "vpsPrepare" and set(params) == {"id", "port", "bbr"}:
        if type(params["id"]) is not str or not SELECT_ID.fullmatch(params["id"]) or type(params["bbr"]) is not bool:
            raise ValueError("invalid_args")
        return {"id": params["id"], "port": valid_port(params["port"], new=True), "bbr": params["bbr"]}
    if op == "vpsInstallNode" and set(params)=={"id"} and type(params["id"]) is str and SELECT_ID.fullmatch(params["id"]):
        return {"id": params["id"]}
    raise ValueError("invalid_args")


def _exact(conn, amount):
    data = bytearray()
    while len(data) < amount:
        part = conn.recv(amount - len(data))
        if not part:
            raise VpsUnavailable("invalid_worker_frame")
        data.extend(part)
    return bytes(data)


def receive(conn):
    size = int.from_bytes(_exact(conn, 4), "big")
    if not 0 < size <= LIMIT:
        raise VpsUnavailable("invalid_worker_frame")
    packet = json.loads(_exact(conn, size))
    if type(packet) is not dict:
        raise VpsUnavailable("invalid_worker_frame")
    return packet


def send(conn, packet):
    raw = json.dumps(packet, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode("ascii")
    if not 0 < len(raw) <= LIMIT:
        raise VpsUnavailable("invalid_worker_frame")
    conn.sendall(len(raw).to_bytes(4, "big") + raw)


def peer_uid(conn):
    _, uid, _ = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    return uid


def fixed_worker_call(path, uid, op, args):
    p = Path(path)
    if not p.is_absolute() or p.name != "upravlenie-vps-stage.sock" or uid <= 0:
        raise VpsUnavailable("invalid_worker_configuration")
    try:
        if not stat.S_ISSOCK(p.lstat().st_mode) or p.parent.stat().st_mode & 0o002:
            raise VpsUnavailable("invalid_worker_configuration")
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
            conn.settimeout(4)
            conn.connect(str(p))
            if peer_uid(conn) != uid:
                raise VpsUnavailable("untrusted_worker")
            send(conn, {"op": op, "args": args})
            return receive(conn)
    except (OSError, ValueError, RecursionError):
        raise VpsUnavailable("worker_unavailable") from None


def _safe_node(item, *, with_time=False):
    if type(item) is not dict or type(item.get("state")) is not str or item["state"] not in NODE_STATES:
        return None
    out={"state":item["state"]}
    if type(item.get("reason")) is str and item["reason"] in NODE_REASONS:
        out["reason"]=item["reason"]
    if with_time:
        t=item.get("checkedAt")
        if type(t) is not int or not 1<=t<=4_000_000_000:
            return None
        out["checkedAt"]=t
    return out


def _safe_item(item, *, node_enabled=False):
    if type(item) is not dict or type(item.get("state")) is not str or item.get("state") not in STATES:
        raise VpsUnavailable("invalid_worker_reply")
    if type(item.get("id")) is not str or not SELECT_ID.fullmatch(item["id"]):
        raise VpsUnavailable("invalid_worker_reply")
    out = {"id": item["id"], "state": item["state"]}
    try:
        out["ip"] = data_ip(item.get("ip"))
        out["port"] = valid_port(item.get("port"))
    except ValueError:
        raise VpsUnavailable("invalid_worker_reply") from None
    if type(item.get("reason")) is str and item.get("reason") in REASONS:
        out["reason"] = item["reason"]
    if type(item.get("phase")) is str and item["phase"] in PHASES:
        out["phase"] = item["phase"]
    if type(item.get("ssh")) is str and item["ssh"] in SSH_STATES:
        out["ssh"] = item["ssh"]

    if node_enabled and out.get("state")=="prepared" and out.get("phase")=="final_check" and out.get("ssh")=="new_verified":
        out["canInstallNode"]=item.get("canInstallNode") is True
        n=_safe_node(item.get("node"),with_time=True)
        if n is not None:out["node"]=n

    return out


def _safe_result(op, result, *, node_enabled=False):
    if type(result) is not dict:
        raise VpsUnavailable("invalid_worker_reply")
    if op == "vpsStatus":
        xs = result.get("items")
        if type(xs) is not list or len(xs) > 40:
            raise VpsUnavailable("invalid_worker_reply")
        n_on=node_enabled and result.get("canInstallNodes") is True
        out={"enabled": True, "canPrepare": result.get("canPrepare") is True,
             "items": [_safe_item(x,node_enabled=n_on) for x in xs]}
        if n_on:out["canInstallNodes"]=True
        return out
    if op=="vpsInstallNode":
        n=_safe_node(result)
        if n is None:raise VpsUnavailable("invalid_worker_reply")
        return n
    if type(result.get("state")) is not str or result.get("state") not in STATES:
        raise VpsUnavailable("invalid_worker_reply")
    out = {"state": result["state"]}
    if type(result.get("reason")) is str and result.get("reason") in REASONS:
        out["reason"] = result["reason"]
    if "item" in result:
        out["item"] = _safe_item(result["item"])
    return out


def dispatch_vps(op, method, params, *, env=None, call=fixed_worker_call):
    """Call only after the existing Android BFF has authorized the owner."""
    if op in ("vpsWorkflowStatus","vpsStartWorkflow","vpsRetryWorkflow"):
        # The BFF loads this file directly under Python's isolated mode.
        source_dir = str(Path(__file__).resolve().parent)
        if sys.flags.isolated and source_dir not in sys.path:
            sys.path.insert(0, source_dir)
        from vps_workflow_bridge import one_click_bff, VpsUnavailable as BridgeUnavailable
        try:
            return one_click_bff(op,method,params,env=env,call=call)
        except BridgeUnavailable as e:
            # backend.py may load this module by an isolated package alias.
            raise VpsUnavailable(str(e)) from None
    env = os.environ if env is None else env
    if COMMANDS.get(op) != method or op not in COMMANDS:
        raise ValueError("invalid_operation")
    if env.get("UPRAVLENIE_VPS_STAGE") != "1":
        if op == "vpsStatus":
            return {"enabled": False}
        raise VpsUnavailable("feature_disabled")
    node_enabled=env.get("UPRAVLENIE_NODE_STAGE")=="1"
    if op=="vpsInstallNode" and not node_enabled:
        raise VpsUnavailable("feature_disabled")
    args = request_body(op, params)
    try:
        uid = int(env.get("UPRAVLENIE_VPS_STAGE_UID", "0"))
        if uid < 1:
            raise ValueError()
        path = env["UPRAVLENIE_VPS_STAGE_SOCKET"]
    except (TypeError, ValueError, KeyError):
        raise VpsUnavailable("invalid_worker_configuration") from None
    return _safe_result(op, call(path, uid, op, args),node_enabled=node_enabled)


def dispatch_prep_release(op, method, params, *, env=None, call=fixed_worker_call):
    """Owner API surface for the preparation-only release; legacy fixtures stay internal."""
    if op not in PUBLIC_PREP_COMMANDS:
        raise ValueError("invalid_operation")
    return dispatch_vps(op,method,params,env=env,call=call)
