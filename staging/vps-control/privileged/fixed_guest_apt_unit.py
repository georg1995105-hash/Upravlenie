"""Fixed local Noble package unit. No command, path or package arguments come from requesters."""
from __future__ import annotations

import hashlib
import importlib
import json
import os
import re
import secrets
import sqlite3
import stat
import subprocess
import sys
import time
from pathlib import Path

if __name__ == "__main__":
    root=Path("/usr/local/libexec/phantom-vps-prep")
    path=root/"fixed_guest_apt_unit.py"
    if tuple(sys.argv[1:]) != ("--apply-local-job",) or os.geteuid()!=0 or Path(__file__)!=path:
        raise SystemExit("fixed_apt_installed_entry_required")
    for p in (root,path):
        s=p.lstat()
        if p.is_symlink() or s.st_uid!=0 or s.st_mode&0o022:
            raise SystemExit("fixed_apt_installed_entry_untrusted")
    sys.path.insert(0,str(root))

from command_gate import Blocked, SHA, require

WORK=Path("/var/lib/phantom-vps-prep")
CONFIG=Path("/etc/phantom-vps-prep")
UNIT="phantom-vps-fixed-apt-apply.service"
UNIT_FILE=Path("/etc/systemd/system")/UNIT
ENTRY="/usr/local/libexec/phantom-vps-prep/fixed_guest_apt_unit.py"
SYSTEMCTL="/usr/bin/systemctl"
MAX_SECONDS=195
CAP_MASK=sum(1<<n for n in (0,1,3,4,6,7,31))
IDENTITY_CAPS=(1<<6)|(1<<7)
REQUIRED_CAPS=(1<<0)|(1<<1)|(1<<3)|IDENTITY_CAPS
UNIT_TEXT=(
    "[Unit]\nDescription=Phantom fixed authenticated Noble offline package apply\n"
    "ConditionPathExists=/etc/phantom-vps-prep/approved-host.json\n"
    "[Service]\nType=oneshot\nUser=root\nGroup=phantom-prep\nUMask=0077\n"
    "NoNewPrivileges=yes\nPrivateTmp=yes\nPrivateDevices=yes\nProtectHome=yes\n"
    "ProtectKernelTunables=yes\nProtectKernelModules=yes\nProtectControlGroups=yes\n"
    "RestrictAddressFamilies=AF_UNIX AF_NETLINK\nIPAddressDeny=any\n"
    "CapabilityBoundingSet=CAP_CHOWN CAP_DAC_OVERRIDE CAP_FOWNER CAP_FSETID CAP_SETGID CAP_SETUID CAP_SETFCAP\n"
    "AmbientCapabilities=CAP_SETUID\nLimitCORE=0\nTimeoutStartSec=195s\n"
    "ExecStart=/usr/bin/python3 -I -B "+ENTRY+" --apply-local-job\n"
)

def _canon(obj):
    return json.dumps(obj,sort_keys=True,separators=(",",":"),ensure_ascii=True).encode("ascii")

def _private_dir(path):
    s=path.lstat()
    require(stat.S_ISDIR(s.st_mode) and not path.is_symlink() and s.st_uid==0
            and not s.st_mode&0o077 and path==path.resolve(),"fixed_apt_private_directory_insecure")

def read_protected(path,**kwargs):
    # The stage renderer can obtain the immutable unit without loading the privileged role stack.
    from launcher_scope import read_protected as load
    return load(path,**kwargs)

def _read(path):
    return json.loads(read_protected(path,modes=(0o600,),limit=18000))

def _new(path,obj):
    data=_canon(obj)
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,"wb") as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    fd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)

def _semantic(scope,d,boot,p,nonce,issued):
    return dict(job=scope.plan.binding_id,scope=d,instance=scope.admission.host.instance,
                fingerprint=scope.admission.host.fingerprint,boot=boot,digest=p.digest,
                action="apply_packages",nonce=nonce,issued=issued)

def _fixed_unit():
    require(read_protected(UNIT_FILE,modes=(0o644,),limit=12000)==UNIT_TEXT.encode("ascii"),
            "fixed_apt_unit_missing_or_unreviewed")
    names=("FragmentPath","DropInPaths","NeedDaemonReload","LoadState","User","Group","NoNewPrivileges","AmbientCapabilities","ExecStart")
    cmd=(SYSTEMCTL,"show","--no-pager",*(x for n in names for x in ("-p",n)),UNIT)
    r=subprocess.run(cmd,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                     text=True,shell=False,check=False,timeout=5)
    require(r.returncode==0 and len(r.stdout)<8500,"fixed_apt_unit_not_loaded")
    v=dict(l.split("=",1) for l in r.stdout.splitlines() if "=" in l)
    fields=dict(FragmentPath=str(UNIT_FILE),DropInPaths="",NeedDaemonReload="no",
                LoadState="loaded",User="root",Group="phantom-prep",NoNewPrivileges="yes",AmbientCapabilities="cap_setuid")
    require(all(v.get(k)==x for k,x in fields.items()),"fixed_apt_unit_override_or_stale")
    argv="/usr/bin/python3 -I -B "+ENTRY+" --apply-local-job"
    require(v.get("ExecStart","").startswith("{ path=/usr/bin/python3 ; argv[]="+argv+" ; "),
            "fixed_apt_unit_unexpected_execstart")

def _pending(scope,now,work=WORK):
    """Read only the journal owned by the already-authorized guest broker."""
    from command_gate import _canonical
    from fresh_signed_pipeline import signed_fields
    host=scope.admission.host
    cut=scope.plan.requested_port is not None
    db=work/("gate.sqlite" if cut else "keep22.sqlite")
    meta=db.lstat()
    require(stat.S_ISREG(meta.st_mode) and not db.is_symlink() and meta.st_uid==0
            and not meta.st_mode&0o022,"fixed_apt_pending_journal_untrusted")
    with sqlite3.connect(db.as_uri()+"?mode=ro",uri=True,timeout=2) as con:
        con.execute("PRAGMA query_only=ON")
        if cut:
            row=con.execute("SELECT owner,instance,addr,fingerprint,port,bbr,phase,pending,lease_until FROM job WHERE job=?",
                            (scope.plan.binding_id,)).fetchall()
            require(len(row)==1 and row[0][:8]==(host.owner,host.instance,host.ip,host.fingerprint,
                    scope.plan.requested_port,int(scope.bbr),"armed","apply_packages")
                    and type(row[0][8]) is int and now<row[0][8],"fixed_apt_exact_pending_phase_missing")
        else:
            binding=hashlib.sha256(_canonical(signed_fields(scope))).hexdigest()
            row=con.execute("SELECT owner_binding,instance,job,phase,pending FROM keep22 WHERE instance=? OR job=?",
                            (host.instance,scope.plan.binding_id)).fetchall()
            require(row==[(binding,host.instance,scope.plan.binding_id,"armed","apply_packages")],
                    "fixed_apt_exact_pending_phase_missing")
    return True

def _baseline(bound,now,work=WORK):
    from runtime_state import RuntimeState
    from stock_keep22_native import active, rec, trusted_host_files
    scope=bound.scope;host=scope.admission.host
    require(bool(scope.stock_keep22),"fixed_apt_only_stock_scope_supported")
    state=RuntimeState(work,None)
    boot=state.read_boot(scope.plan.binding_id)
    require(boot==Path("/proc/sys/kernel/random/boot_id").read_text().strip(),
            "fixed_apt_guest_boot_changed")
    q=rec("original.json")
    require(q["job"]==scope.plan.binding_id and q["scope"]==bound.digest and q["boot"]==boot
            and q["pin"]==host.fingerprint and q["instance"]==host.instance
            and type(q["due"]) is int and q["due"]>now+MAX_SECONDS+25
            and active(),"fixed_apt_local_rollback_not_armed")
    trusted_host_files(host.instance,host.fingerprint)
    _pending(scope,now,work)
    plan=state.load_plan(scope.plan.binding_id)
    require(type(plan.digest) is str and SHA.fullmatch(plan.digest),"fixed_apt_invalid_saved_plan")
    return boot,plan

def _process_caps(read_status):
    status=dict(l.split(":",1) for l in read_status.splitlines() if ":" in l)
    permitted=int(status["CapPrm"],16); effective=int(status["CapEff"],16)
    bounded=int(status["CapBnd"],16); ambient=int(status["CapAmb"],16)
    uid=tuple(map(int,status["Uid"].split()))
    require(uid==(0,0,0,0) and status["NoNewPrivs"].strip()=="1",
            "fixed_apt_dedicated_unit_caps_not_exact")
    require(bool(permitted&(1<<7)) and bool(effective&(1<<7)),"fixed_apt_kernel_setuid_not_effective")
    require(ambient==1<<7,"fixed_apt_unexpected_ambient_mask")
    require(effective&REQUIRED_CAPS==REQUIRED_CAPS and permitted&REQUIRED_CAPS==REQUIRED_CAPS
            and bounded&REQUIRED_CAPS==REQUIRED_CAPS
            and not (effective|permitted|bounded)&~CAP_MASK,"fixed_apt_dedicated_unit_caps_not_exact")


_CLOSED_BOUNDARIES={"capability_profile":"caps","kernel_own_service":"invocation","pid1_invocation":"invocation",
 "loaded_fixed_unit":"unit","noble_guest":"host","private_state":"identity","signed_host_scope":"scope",
 "owner_epoch":"owner","fresh_without_apply":"pending","signed_profile_and_guest_boot":"host",
 "exact_signed_archives":"archive","signed_readonly_intent":"auth","short_owner_lease":"time",
 "preflight_local_claim":"claim","exact_solver":"plan","secure_named_reader":"permissions",
 "exact_readonly_apt_preview":"apt","immutable_packages_and_receipt":"receipt",
 "load_runtime_module":"dependency","load_scope_module":"dependency","load_owner_module":"dependency",
 "load_preflight_module":"dependency","require_runtime_symbols":"dependency","require_scope_symbols":"dependency",
 "require_owner_symbols":"dependency","require_preflight_symbols":"dependency","self_capability_context":"caps",
 "kernel_cgroup_context":"invocation","systemd_invocation_context":"invocation","static_unit_and_loaded_properties":"unit",
 "fresh_mode_selection":"intent","owner_context_construction":"owner","fixed_worker_boot_and_rollback":"watchdog",
 "artifact_read_scope":"intent","claim_review":"claim","post_apply_boot_and_packages":"receipt",
 "signed_guest_host_files":"host","plan_catalog_context":"archive","role_profile_time":"time",
 "preflight_intent_storage":"intent","preflight_envelope_verification":"auth","preflight_dpkg_snapshot":"receipt",
 "preflight_cache_scope":"permissions","preflight_cache_lock_and_reader":"permissions",
 "preflight_publish_receipt":"receipt","pinned_host_identity":"host"}
_CLOSED_REASONS={"fixed_apt_kernel_setuid_not_effective","fixed_apt_unexpected_ambient_mask","fixed_apt_dedicated_unit_caps_not_exact",
 "fixed_apt_requires_own_systemd_unit","fixed_apt_systemd_invocation_missing","fixed_apt_unit_missing_or_unreviewed",
 "fixed_apt_unit_override_or_stale","fixed_apt_unit_unexpected_execstart","fixed_apt_owner_not_current",
 "fixed_apt_preflight_owner_not_current","launch_review_expired_or_disabled","fixed_apt_preflight_not_signed_for_exact_scope",
 "fixed_apt_preflight_dpkg_changed","fixed_apt_preflight_requires_pristine_job_journals","fixed_apt_preflight_cache_uid_not_read_only",
 "offline_apt_reader_scope_invalid","offline_apt_package_cache_unprotected","offline_apt_archive_changed"}

def _boundary(stage,fn,*args,**kwargs):
    label=_CLOSED_BOUNDARIES.get(stage) if type(stage) is str else None
    if label is None:
        stage,label="unclassified_boundary","unknown_boundary"
    # Emit only an enumeration before entering; the retained last stage remains useful if execution terminates.
    print(json.dumps({"fixed_apt_boundary":stage,"class":"enter","reason":None},separators=(",",":")),flush=True)
    try:
        return fn(*args,**kwargs)
    except Exception as e:
        reason=e.args[0] if isinstance(e,Blocked) and len(e.args)==1 and type(e.args[0]) is str else None
        if reason not in _CLOSED_REASONS:
            reason=None
        if isinstance(e,(TimeoutError,subprocess.TimeoutExpired)):
            label="timeout"
        elif isinstance(e,PermissionError):
            label="permissions"
        elif isinstance(e,FileNotFoundError):
            label="missing"
        print(json.dumps({"fixed_apt_boundary":stage,"class":label,"reason":reason},separators=(",",":")),flush=True)
        raise

def _trusted_invocation():
    status=_boundary("self_capability_context",Path("/proc/self/status").read_text)
    _boundary("capability_profile",_process_caps,status)
    cgroups=_boundary("kernel_cgroup_context",Path("/proc/self/cgroup").read_text).splitlines()
    _boundary("kernel_own_service",require,any(l=="0::/system.slice/"+UNIT for l in cgroups),"fixed_apt_requires_own_systemd_unit")
    iv=_boundary("systemd_invocation_context",os.environ.get,"INVOCATION_ID","")
    _boundary("pid1_invocation",require,re.fullmatch(r"[a-f0-9]{32}",iv) is not None,
              "fixed_apt_systemd_invocation_missing")

def _intent_path(work):
    return work/"fixed-offline-apt"

def _require_intent(req,bound,boot,plan,now):
    require(type(req) is dict and type(req.get("nonce")) is str
            and re.fullmatch(r"[a-f0-9]{32}",req["nonce"]) and type(req.get("issued")) is int
            and req["issued"]<=now<req["issued"]+30
            and req==_semantic(bound.scope,bound.digest,boot,plan,req["nonce"],req["issued"]),
            "fixed_apt_launch_intent_not_current_or_exact")

def dispatch(bound,plan,clock,active_scope,*,work=WORK,run=subprocess.run):
    """Broker requests only a fixed systemd unit; it receives no UID-changing capability."""
    require(active_scope() is True,"fixed_apt_owner_not_current")
    _fixed_unit()
    _private_dir(work)
    now=int(clock())
    boot,expected=_baseline(bound,now,work)
    require(plan==expected and bool(plan.versions),"fixed_apt_saved_plan_changed")
    p=_intent_path(work)
    p.mkdir(mode=0o700,exist_ok=False)
    _private_dir(p)
    req=_semantic(bound.scope,bound.digest,boot,expected,secrets.token_hex(16),now)
    _new(p/"intent.json",req)
    argv=(SYSTEMCTL,"--no-ask-password","start","--wait",UNIT)
    try:
        proc=run(argv,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                 shell=False,check=False,timeout=MAX_SECONDS+5)
    except (OSError,subprocess.TimeoutExpired):
        require(False,"fixed_apt_execution_unknown")
    require(proc.returncode==0,"fixed_apt_execution_refused")
    try:
        ok=_read(p/"claim.json")==req and _read(p/"receipt.json")==dict(req,outcome="packages_verified")
    except (OSError,ValueError,TypeError,Blocked):
        ok=False
    require(ok,"fixed_apt_no_exact_terminal_receipt")

def _installed_exactly(versions,output):
    # dpkg-query binary:Package may add :amd64 for Multi-Arch: same.
    expected={v.replace(":amd64=","=")+":installed" for v in versions}
    rows=output.splitlines()
    return len(rows)==len(expected)==len(versions) and {r.replace(":amd64=","=") for r in rows}==expected

def run_worker(*,clock=time.time,work=WORK):
    """Executed only by PID1 in the pre-reviewed capability-scoped unit."""
    _trusted_invocation()
    _boundary("static_unit_and_loaded_properties",_fixed_unit)
    rt=_boundary("load_runtime_module",importlib.import_module,"guest_runtime_binding")
    scope_module=_boundary("load_scope_module",importlib.import_module,"launcher_scope")
    gb=_boundary("load_owner_module",importlib.import_module,"launch_guest_broker")
    load,=_boundary("require_scope_symbols",lambda:(scope_module.load,))
    CurrentGuestApproval,validate_os=_boundary("require_owner_symbols",lambda:(gb.CurrentGuestApproval,gb.validate_os))
    _boundary("noble_guest",validate_os)
    _boundary("private_state",_private_dir,work)
    path=_boundary("fresh_mode_selection",_intent_path,work)
    bound=_boundary("signed_host_scope",load,CONFIG,"guest_broker")
    owner=_boundary("owner_context_construction",CurrentGuestApproval,bound,clock)
    _boundary("owner_epoch",lambda:require(owner.host() and owner.owner(bound.scope),"fixed_apt_owner_not_current"))
    readonly=_boundary("fresh_mode_selection",lambda:not path.exists() and not path.is_symlink())
    if readonly:
        pa=_boundary("load_preflight_module",importlib.import_module,"fixed_guest_apt_preflight")
        launch=_boundary("require_preflight_symbols",getattr,pa,"run_inside_fixed_unit")
        return launch(bound,owner,clock,work)
    OfflineApt,SignedOfflineCatalog,LocalRunner,profile=_boundary("require_runtime_symbols",
                 lambda:(rt.OfflineApt,rt.SignedOfflineCatalog,rt.LocalRunner,rt.profile))
    _private_dir(path)
    now=int(clock())
    boot,plan=_boundary("fixed_worker_boot_and_rollback",_baseline,bound,now,work)
    _boundary("artifact_read_scope",require,bool(plan.versions),"fixed_apt_empty_plan")
    req=_boundary("artifact_read_scope",_read,path/"intent.json")
    _boundary("claim_review",_require_intent,req,bound,boot,plan,now)
    meta,_=_boundary("role_profile_time",profile,bound,now)
    runner=LocalRunner(approved_runtime=True)
    apt=OfflineApt(runner,SignedOfflineCatalog(bound,meta["keyring_sha"],clock))
    archives=apt.verify_exact(plan,verified=True)
    # Once-only durable claim BEFORE the portion that can change package state.
    require(owner.host() and owner.owner(bound.scope),"fixed_apt_owner_not_current")
    _boundary("claim_review",_pending,bound.scope,int(clock()),work)
    _boundary("preflight_local_claim",_new,path/"claim.json",req)
    apt._unit_apply_verified_archives(plan,archives)
    require(Path("/proc/sys/kernel/random/boot_id").read_text().strip()==boot,"fixed_apt_guest_boot_changed")
    names=tuple(v.split("=",1)[0] for v in plan.versions)
    m=("/usr/bin/dpkg-query","-W","-f="+chr(36)+"{binary:Package}="+chr(36)+"{Version}:"+chr(36)+"{db:Status-Status}"+chr(10),*names)
    out=subprocess.run(m,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                          text=True,shell=False,check=False,timeout=6)
    require(out.returncode==0 and _installed_exactly(plan.versions,out.stdout),
            "fixed_apt_installed_package_readback_failed")
    _new(path/"receipt.json",dict(req,outcome="packages_verified"))

if __name__=="__main__":
    try:run_worker()
    except Exception:raise SystemExit("FIXED_GUEST_APT_UNIT_REFUSED") from None
