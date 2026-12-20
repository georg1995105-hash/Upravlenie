
"""Concrete offline-Noble wiring shared by the fresh guest broker. No invocation at import."""
import pwd,struct,tempfile,threading
from contextlib import contextmanager
import base64,hashlib,hmac,json,os,re,stat,subprocess
from pathlib import Path
from command_gate import require,verify_envelope,Ticket,SHA
from launcher_scope import read_protected
from noble_runtime import Assets,NobleHost,SSH,SOCKET,JAIL,U4,U6,UCONF
from noble_linux_tools import LocalRunner,LocalTimer,Tools,AptFileProof
from guest_observation import GuestObserver,BootExpectation,estimate_signed_plan_space
from runtime_state import RuntimeState
from ubuntu_steps import INSTALL_ROW,APT,APT_SETTINGS,PKG,VERSION,Plan,parse_plan
from watchdog import MANAGED,RollbackStore,ScopeFiles,units
from transition import Journal
from guest_executor import GuestExecutor
from signed_keep22_stage import SignedKeep22Stage

ROOT=Path("/etc/phantom-vps-prep")
WORK=Path("/var/lib/phantom-vps-prep")
OS=Path("/")
APT_ASSETS=WORK/"offline-apt"
APT_PACKAGE_CACHE=Path("/var/cache/phantom-vps-prep-archives")
GUEST_PROFILE="vps-noble-local-profile-v1"
CATALOG="vps-noble-official-offline-catalog-v1"
NAME_RE=re.compile(r"[A-Za-z0-9._+%~:-]{1,204}\Z")
NARROW_PORTS=frozenset({22})

def hash_file(path,*,max_bytes):
    p=Path(path);s=p.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and not s.st_mode&0o022 and
      0<s.st_size<=max_bytes and p==p.resolve(),"unsigned_offline_apt_file")
    h=hashlib.sha256()
    fd=os.open(p,os.O_NOFOLLOW|os.O_RDONLY)
    with os.fdopen(fd,"rb") as f:
        n=os.fstat(f.fileno())
        require((n.st_dev,n.st_ino,n.st_size)==(s.st_dev,s.st_ino,s.st_size),"offline_apt_changed")
        for b in iter(lambda:f.read(1024*1024),b""):h.update(b)
    return h.hexdigest()
def parse_blob(s):
    if s is None:return None
    require(type(s) is list and len(s)==2 and type(s[0]) is int and s[0] in (0o600,0o640,0o644)
            and type(s[1]) is str and 0<len(s[1])<=130000,"untrusted_guest_assets")
    x=base64.b64decode(s[1],validate=True)
    require(0<len(x)<=98304,"untrusted_guest_assets")
    return s[0],x

SECURITY_FIXED_NOBLE_FAIL2BAN="1.0.2-3ubuntu0.1"
APT_CACHE="/usr/bin/apt-cache"
DPKG="/usr/bin/dpkg"
APT_ORIGIN=re.compile(r"\s+(?:\d+)\s+https?://(?:archive|security)\.ubuntu\.com/ubuntu/?\s+noble-(?:updates|security)/universe\s+amd64\s+Packages\s*")
INDEX_NAME=re.compile(r"(?:archive|security)\.ubuntu\.com_ubuntu_dists_noble-(?:updates|security)_universe_binary-amd64_Packages(?:\.[A-Za-z0-9]+)?")
VERSION_TEXT=re.compile(r"[A-Za-z0-9~:+.-]{1,128}")
def verify_noble_fail2ban_selection(run, settings, plans, verified_indexes):
    require(type(verified_indexes) in (tuple,list,dict) and any(INDEX_NAME.fullmatch(x) for x in verified_indexes if type(x) is str),
            "signed_noble_fail2ban_updates_index_required")
    output=run((APT_CACHE,*settings,"policy","fail2ban"))
    require(type(output) is str and len(output)<16000,"noble_fail2ban_candidate_unverified")
    sel=re.findall(r"^  Candidate:\s+([^\s]+)\s*$",output,re.M)
    inst=re.findall(r"^  Installed:\s+([^\s]+)\s*$",output,re.M)
    require(len(sel)==1 and len(inst)==1 and VERSION_TEXT.fullmatch(sel[0]) is not None,"noble_fail2ban_candidate_unverified")
    candidate,installed=sel[0],inst[0]
    # The candidate version itself must be indexed by verified updates/security;
    # seeing a good origin elsewhere in the version table is insufficient.
    lines=output.splitlines()
    matched=False
    for i,line in enumerate(lines):
        match=re.fullmatch(r"\s*(?:\*\*\*\s+)?(\S+)\s+\d+\s*",line)
        if not match or match[1]!=candidate:continue
        for following in lines[i+1:]:
            if re.fullmatch(r"\s*(?:\*\*\*\s+)?(\S+)\s+\d+\s*",following):break
            if APT_ORIGIN.fullmatch(following):matched=True
    require(matched,"noble_fail2ban_candidate_not_from_verified_updates")
    try:
        run((DPKG,"--compare-versions",candidate,"ge",SECURITY_FIXED_NOBLE_FAIL2BAN))
    except (ValueError,RuntimeError):
        require(False,"noble_fail2ban_python312_fix_missing")
    pins=[x for x in plans if x.startswith("fail2ban=")]
    require(len(pins)<=1 and (pins==["fail2ban="+candidate] if installed!=candidate or pins else installed==candidate),
            "offline_apt_plan_omits_supported_fail2ban")
    return candidate

def profile(bound,now,config=ROOT):
    raw=read_protected(config/"reviewed-runtime.json",modes=(0o440,0o444,0o640,0o644))
    o=verify_envelope(raw,bound.keys["provider"],GUEST_PROFILE)
    require(set(o)=={"scope","issued","expires","mode","sources","asset_sha","keyring_sha","console_recovery","ready_boot","target_kernel","pending_other_updates","ssh_identity_sha"}
        and o["scope"]==bound.digest and o["mode"] in ("ssh.service","ssh.socket")
        and type(o["issued"]) is int and type(o["expires"]) is int and o["issued"]<=now<o["expires"]<=bound.expires
        and o["console_recovery"] is True and type(o["ready_boot"]) is str and
           re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}",o["ready_boot"])
        and all(type(o[k]) is str and SHA.fullmatch(o[k]) for k in ("asset_sha","keyring_sha"))
        and type(o["target_kernel"]) is str and re.fullmatch(r"[0-9][A-Za-z0-9._+-]{1,95}",o["target_kernel"])
        and type(o["pending_other_updates"]) is int and 0<=o["pending_other_updates"]<=10000
        and type(o["ssh_identity_sha"]) is str and SHA.fullmatch(o["ssh_identity_sha"])
        and type(o["sources"]) is list and 1<=len(o["sources"])<=10,
        "untrusted_guest_runtime_profile")
    import ipaddress
    for v in o["sources"]:
        require(type(v) is str and str(ipaddress.ip_network(v,strict=True))==v and
                ipaddress.ip_network(v,strict=True).prefixlen in (32,128),"unsafe_ssh_source")
    data=read_protected(config/"managed-assets.json",modes=(0o440,0o444,0o640,0o644),limit=131072)
    require(hmac.compare_digest(hashlib.sha256(data).hexdigest(),o["asset_sha"]),"untrusted_guest_assets")
    x=json.loads(data)
    require(type(x) is dict and set(x)=={"baseline","dual","final"},"untrusted_guest_assets")
    for v in x.values():require(type(v) is dict and set(v)==MANAGED,"untrusted_guest_assets")
    return o,Assets(*({k:parse_blob(x[q][k]) for k in MANAGED} for q in ("baseline","dual","final")),
                    tuple(o["sources"]),o["mode"])

class SignedOfflineCatalog:
    """Only an independently authenticated, short-lived Ubuntu repository artifact can supply APT."""
    def __init__(self,bound,expected_keyring,clock):
        self.b=bound;self.clock=clock; self.keyring=AptFileProof.standard(expected_keyring)
    def load(self,*,rehash,with_indexes=False,with_archives=False):
        raw=read_protected(ROOT/"official-offline-apt.json",modes=(0o440,0o444,0o640,0o644))
        o=verify_envelope(raw,self.b.keys["provider"],CATALOG);now=int(self.clock())
        require(set(o)=={"scope","issued","expires","official_ubuntu_signed","plans","lists","archives"}
             and o["scope"]==self.b.digest and o["official_ubuntu_signed"] is True
             and type(o["issued"]) is int and type(o["expires"]) is int
             and o["issued"]<=now<o["expires"]<=self.b.expires and self.keyring.verify(),
             "offline_apt_catalog_missing_or_expired")
        vals=o["plans"]
        require(type(vals) is list and len(vals)<=250 and all(type(x) is str and "=" in x for x in vals)
          and tuple(vals)==tuple(sorted(set(vals))),"offline_apt_plan_unreviewed")
        for r,v in map(lambda x:x.split("=",1),vals):
            require(bool(PKG.fullmatch(r) and VERSION.fullmatch(v)),"offline_apt_plan_unreviewed")
        for field,root in (("lists",WORK/"apt-lists"),("archives",APT_ASSETS)):
            pp=o[field]
            require(type(pp) is dict and 0<=len(pp)<=280 and (field!="lists" or bool(pp)),"offline_apt_catalog_incomplete")
            for n,h in pp.items():
                require(type(n) is str and NAME_RE.fullmatch(n) and not n.startswith(".") and
                   type(h) is str and SHA.fullmatch(h) and (field!="archives" or n.endswith(".deb")),
                   "offline_apt_file_not_approved")
                if rehash:require(hmac.compare_digest(hash_file(root/n,max_bytes=2**31),h),"offline_apt_file_changed")
            if field=="archives":
                extra=set(p.name for p in root.iterdir())-{"lock","partial"}
                require(extra==set(pp),"offline_apt_package_cache_has_unreviewed_packages")
            else:
                actual={p.name for p in root.iterdir()}-{"lock","partial","auxfiles"}
                require(actual==set(pp),"offline_apt_list_contains_unreviewed_metadata")
        raw=tuple(vals)
        plan=Plan(raw,hashlib.sha256(json.dumps(raw,separators=(",",":")).encode()).hexdigest())
        require(not (with_indexes and with_archives),"offline_apt_catalog_result_invalid")
        if with_archives:return plan,dict(o["archives"])
        return (plan,tuple(sorted(o["lists"]))) if with_indexes else plan
    def verify(self):
        self.load(rehash=False);return True

def _named_apt_acl(uid,owner_perms,apt_perms):
    """Linux POSIX ACL xattr: owner + one named reader, no group or other grants."""
    require(type(uid) is int and 0<uid<2**32-1 and owner_perms in (6,7) and apt_perms in (1,4),
            "offline_apt_reader_scope_invalid")
    sentinel=2**32-1
    entries=((1,owner_perms,sentinel),(2,apt_perms,uid),(4,0,sentinel),(16,apt_perms,sentinel),(32,0,sentinel))
    return struct.pack("<I",2)+b"".join(struct.pack("<HHI",*entry) for entry in entries)

def _private_cache_directory(p):
    d=p.lstat()
    require(stat.S_ISDIR(d.st_mode) and not p.is_symlink() and d.st_uid==0
        and not d.st_mode&0o067 and p==p.resolve(),"offline_apt_package_cache_unprotected")

def _cache_probe_for_apt(p,flag):
    require(flag in ("-r","-w","-x"),"offline_apt_reader_scope_invalid")
    q=subprocess.run(("/usr/sbin/runuser","-u","_apt","--","/usr/bin/test",flag,str(p)),
        stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=False,timeout=5,
        env={"PATH":"/usr/sbin:/usr/bin","LC_ALL":"C"},shell=False)
    return q.returncode==0

@contextmanager
def _verified_reader_cache(archives):
    """Expose just signed public .deb copies to _apt in a bounded managed cache."""
    require(type(archives) is dict and 0<len(archives)<=280,"offline_apt_catalog_incomplete")
    _private_cache_directory(APT_PACKAGE_CACHE)
    uid=pwd.getpwnam("_apt").pw_uid
    acl_dir=_named_apt_acl(uid,7,1);acl_file=_named_apt_acl(uid,6,4)
    os.setxattr(APT_PACKAGE_CACHE,"system.posix_acl_access",acl_dir,follow_symlinks=False)
    with tempfile.TemporaryDirectory(prefix="verified-",dir=APT_PACKAGE_CACHE) as td:
        to=Path(td);_private_cache_directory(to)
        os.setxattr(to,"system.posix_acl_access",acl_dir,follow_symlinks=False)
        require(_cache_probe_for_apt(to,"-x") and not _cache_probe_for_apt(to,"-w"),"offline_apt_reader_scope_invalid")
        for name,expected in sorted(archives.items()):
            require(type(name) is str and NAME_RE.fullmatch(name) and not name.startswith(".") and name.endswith(".deb")
                and type(expected) is str and SHA.fullmatch(expected),"offline_apt_catalog_unreviewed")
            source=APT_ASSETS/name
            src=os.open(source,os.O_NOFOLLOW|os.O_RDONLY)
            dst=to/name
            with os.fdopen(src,"rb") as f:
                st=os.fstat(f.fileno())
                require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022
                    and 0<st.st_size<=900*1024**2,"offline_apt_untrusted_archive")
                w=os.open(dst,os.O_NOFOLLOW|os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
                total=0;digest=hashlib.sha256()
                with os.fdopen(w,"wb") as out:
                    while chunk:=f.read(1024*1024):
                        total+=len(chunk)
                        require(total<=st.st_size,"offline_apt_archive_changed")
                        out.write(chunk);digest.update(chunk)
                    out.flush();os.fsync(out.fileno())
                require(total==st.st_size and hmac.compare_digest(digest.hexdigest(),expected),"offline_apt_archive_changed")
            os.setxattr(dst,"system.posix_acl_access",acl_file,follow_symlinks=False)
            require(_cache_probe_for_apt(dst,"-r") and not _cache_probe_for_apt(dst,"-w"),"offline_apt_reader_scope_invalid")
        yield to


_PRE_APPLY_CLASSES = {
    "signed_owner_current":"auth", "bound_stock_plan":"auth", "isolated_stock_baseline":"policy",
    "local_rollback_active":"watchdog", "saved_exact_plan":"plan", "official_apt_policy":"policy", "local_writer_lock":"lock",
    "durable_apply_claim":"journal", "apt_spawn_channel":"unavailable",
    "disk_footprint":"capacity", "signed_archive_metadata_and_hashes":"hash",
    "exact_apt_simulation":"simulation", "private_verified_cache_and_apt_reader":"permissions",
}

@contextmanager
def _trace_pre_apply(stage):
    """Report only a fixed phase, approved stage and allowlisted class; keep the exception unchanged."""
    import errno
    from command_gate import Blocked
    kind=_PRE_APPLY_CLASSES[stage]
    try:
        yield
    except Exception as exc:
        if isinstance(exc, (TimeoutError, subprocess.TimeoutExpired)):
            kind="timeout"
        elif isinstance(exc,PermissionError):
            kind="permissions"
        elif isinstance(exc,OSError):
            if exc.errno in (errno.EROFS,errno.ENOSPC,errno.EDQUOT):kind="filesystem"
            elif exc.errno in (errno.EAGAIN,errno.EBUSY):kind="unavailable"
            elif exc.errno in (errno.EPERM,errno.EACCES):kind="permissions"
        elif not isinstance(exc,(Blocked,ValueError,TypeError,KeyError,subprocess.CalledProcessError)):
            kind="internal"
        record={"phase":"apply_packages","stage":stage,"class":kind}
        print(json.dumps(record,separators=(",",":")),flush=True)
        raise

_APT_DIAGNOSTIC_LIMIT=16*1024

def _apt_error_class(raw):
    s=raw[-_APT_DIAGNOSTIC_LIMIT:].decode("utf-8","replace").lower()
    table=(
      ("lock",r"could not get lock|unable to (?:acquire|lock)|could not open lock file|another process.*lock|dpkg.*locked"),
      ("trust",r"hash sum mismatch|no_pubkey|not authenticated|unauthenticated|not signed|invalid signature|bad signature"),
      ("solver",r"unmet dependencies|held broken packages|unable to correct problems|requested an impossible situation|not installable"),
      ("archive",r"unable to fetch some archives|no file name for|failed to fetch|archives.*(?:missing|permission denied)|cannot access archive|archive.*not found"),
      ("filesystem",r"read-only file system|no space left|disk quota exceeded"),
      ("dpkg",r"sub-process.*dpkg.*error|dpkg: error|error processing package|pre-installation script|post-installation script"),
      ("permissions",r"permission denied|operation not permitted"),
    )
    return next((kind for kind,pattern in table if re.search(pattern,s)),"other")

def _offline_apt_call(argv,env,*,run=subprocess.run):
    """Cap retained bytes; only a fixed stage, enum and numeric exit can escape."""
    with _trace_pre_apply("apt_spawn_channel"):
        rd,wr=os.pipe2(os.O_CLOEXEC)
    tail=bytearray()
    def drain():
        with os.fdopen(rd,"rb",buffering=0) as stream:
            while chunk:=stream.read(4096):
                tail.extend(chunk)
                if len(tail)>_APT_DIAGNOSTIC_LIMIT:del tail[:-_APT_DIAGNOSTIC_LIMIT]
    watcher=threading.Thread(target=drain,daemon=True)
    try:
        with _trace_pre_apply("apt_spawn_channel"):
            watcher.start()
    except Exception:
        os.close(rd);os.close(wr)
        raise
    state=None;code=None
    with os.fdopen(wr,"wb",buffering=0) as err:
        try:
            q=run(argv,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=err,
                  timeout=170,check=False,shell=False,cwd="/",env=env)
            code=int(q.returncode)
        except subprocess.TimeoutExpired:state="timeout"
        except OSError:state="launch"
    watcher.join(1)
    if code==0 and state is None:return
    state=state or _apt_error_class(bytes(tail))
    print(json.dumps({"phase":"apply_packages","stage":"offline_apt_apply","class":state,"exit":code},
                     separators=(",",":")),flush=True)
    require(False,"offline_apt_install_failed_"+state)

class OfflineApt:
    """No refresh over network, no package downloads, no widening dependency plan."""
    def __init__(self,run,catalog,dispatch_apply=None):
        self.run=run;self.catalog=catalog;self.dispatch_apply=dispatch_apply
    def refresh_isolated_catalog(self):
        self.catalog.load(rehash=True)
    def simulate(self,*,verified):
        require(verified is True,"offline_apt_catalog_not_verified")
        p,names=self.catalog.load(rehash=False,with_indexes=True)
        verify_noble_fail2ban_selection(self.run,APT_SETTINGS,p.versions,names)
        from ubuntu_steps import BASE, pending_updates
        security,_=pending_updates(self.run,names)
        require(security.issubset(p.versions),"offline_apt_security_updates_missing")
        base=(APT,*APT_SETTINGS,"-s","--no-remove","--no-install-recommends","install",*(p.versions or BASE))
        raw=self.run(base)
        require(parse_plan(raw,official_sources_verified=True)==p,"offline_apt_plan_changed")
        for l in raw.splitlines():
            if not l.startswith("Inst "):continue
            f=INSTALL_ROW.fullmatch(l)
            require(f is not None,"offline_apt_plan_changed")
            if f[2]:self.run(("/usr/bin/dpkg","--compare-versions",f[3],"ge",f[2]))
        return p
    def verify_exact(self,p,*,verified):
        with _trace_pre_apply("signed_archive_metadata_and_hashes"):
            signed_plan,archives=self.catalog.load(rehash=True,with_archives=True)
            require(signed_plan==p,"offline_apt_plan_changed")
        with _trace_pre_apply("exact_apt_simulation"):
            require(self.simulate(verified=verified)==p,"offline_apt_plan_changed")
        return archives

    def apply_exact(self,p,*,verified,staging_gate):
        require(staging_gate is True,"offline_apt_plan_changed")
        self.verify_exact(p,verified=verified)
        if not p.versions:return
        require(callable(self.dispatch_apply),"fixed_apt_separate_unit_required")
        self.dispatch_apply(p)

    def _unit_apply_verified_archives(self,p,archives):
        # The installed fixed worker verifies its own PID1 identity/claims before this entry.
        from contextlib import ExitStack
        require(bool(p.versions),"fixed_apt_empty_plan")
        with ExitStack() as stack:
            with _trace_pre_apply("private_verified_cache_and_apt_reader"):
                cache=stack.enter_context(_verified_reader_cache(archives))
            a=(APT,*APT_SETTINGS,"-o","Dir::Cache::archives="+str(cache),"--no-download",
               "-y","--no-remove","--no-install-recommends","install",*p.versions)
            env={"PATH":"/usr/sbin:/usr/bin","LC_ALL":"C","HOME":"/root","DEBIAN_FRONTEND":"noninteractive",
                 "NEEDRESTART_MODE":"l"}
            _offline_apt_call(a,env)


class ConcreteKeep22:
    def __init__(self,host,clock):
        self.host=host;self.clock=clock
    def writer_lock(self):return self.host.writer_lock()
    def t(self,s,b,now):
        return Ticket(s.admission.host,s.plan.binding_id,b["action"],b["nonce"],22,s.bbr,b["expires"],None)
    def inspect_existing_pinned_22(self,s,b,now):
        h=self.host;t=self.t(s,b,now);f=h._fresh(t,{22}); h._files_equal(h.assets.baseline)
        require(h.assets.baseline==h.assets.dual==h.assets.final and
                h.process.verify_ssh_effective({22},f.mode) is True and
                h.process.verify_ufw_effective({22},h.assets.sources) is True,"keep22_baseline_not_verified")
        h.storage.capture_boot(t.job,f.boot_id)
    def plan_signed_noble_apt(self,s,b,now):self.host.simulate_signed_packages(self.t(s,b,now))
    def arm_local_stock_rollback(self,s,b,now):
        h=self.host;t=self.t(s,b,now);h._fresh(t,{22});h._files_equal(h.assets.baseline)
        require(h.process.validate_rules(h.assets.baseline[U4][1],h.assets.baseline[U6][1]) is True,"keep22_ufw_invalid")
        due=now+1200
        shapes={x:[h.assets.baseline[x][1] if h.assets.baseline[x] else None] for x in MANAGED}
        h.storage.watchdog.arm(t.job,due,shapes,old_firewall_enabled=True)
        a,c=units(due,now);h.timer.install_prepared_and_arm(t.job,a,c);h._still_armed(t)
    def apply_exact_packages(self,s,b,now):self.host.apply_exact_packages(self.t(s,b,now))
    def activate_only_ssh22_security_and_verify(self,s,b,now):
        h=self.host;t=self.t(s,b,now);f=h._fresh(t,{22});h._still_armed(t);h._files_equal(h.assets.baseline)
        require(h.process.verify_ssh_effective({22},f.mode) is True and
               h.process.verify_ufw_effective({22},h.assets.sources) is True,"keep22_final_rule_not_verified")
        h.process.run(("/usr/bin/fail2ban-client","-t"))
        h.process.run(("/usr/bin/systemctl","restart","fail2ban.service"))
        h.process.run(("/usr/bin/fail2ban-client","status","sshd"))
        if t.bbr:h.storage.set_bbr(t.job,h.process.enable_bbr_when_verified() is True)
        h.storage.watchdog.commit(t.job);h.timer.disarm_after_durable_commit(t.job)

def bbr_fq():
    p=Path("/proc/sys/net/ipv4/tcp_congestion_control")
    q=Path("/proc/sys/net/core/default_qdisc")
    return p.read_text().strip()=="bbr" and q.read_text().strip()=="fq"

def compose(bound,clock,active,*,approved=False):
    require(approved is True and os.geteuid()==0 and bound.role=="guest_broker","guest_privileged_entry_disabled")
    meta,a=profile(bound,int(clock()))
    s=bound.scope;ad=s.admission; host=ad.host
    f=ScopeFiles(OS);store=RollbackStore(WORK/"rollback.json",f);state=RuntimeState(WORK,store)
    r=LocalRunner(approved_runtime=True)
    timer=LocalTimer(r,store,Path("/etc/systemd/system"),clock,approved_install=True)
    catalog=SignedOfflineCatalog(bound,meta["keyring_sha"],clock)
    proc=Tools(r,catalog,lambda p,o:estimate_signed_plan_space(r,p,o),Path("/run/reboot-required"),native_bbr=bbr_fq)
    exp=BootExpectation(host.owner,host.instance,host.ip,host.fingerprint,meta["expires"],meta["mode"],frozenset(),True)
    obs=GuestObserver(exp,r,official_sources=catalog.verify,
             managed_profile_check=lambda:any(all(f.read(k)==x[k] for k in MANAGED) for x in (a.baseline,a.dual,a.final)),clock=clock)
    live_boot=Path("/proc/sys/kernel/random/boot_id").read_text().strip()
    if live_boot!=meta["ready_boot"]:
        require(state.read_boot(s.plan.binding_id)==meta["ready_boot"],"guest_boot_baseline_mismatch")
    provider=read_protected(ROOT/"provider-firewall.json",modes=(0o440,0o444,0o640,0o644))
    from fixed_guest_apt_unit import dispatch
    runtime=NobleHost(attest=lambda t:active() is True and t.host==host and t.job==s.plan.binding_id and
                t.port==(s.plan.requested_port if s.plan.requested_port is not None else 22),
          observe=obs, apk=OfflineApt(r,catalog,lambda p:dispatch(bound,p,clock,active)),files=f,storage=state,timer=timer,process=proc,
          lock=state.lock,verifier=bound.keys["provider"],provider_evidence=provider,assets=a,clock=clock)
    stock=None;gate_runtime=runtime
    if s.stock_keep22:
        from stock_keep22_native import StockKeep22Native,StockCutoverRuntime
        stock=StockKeep22Native(runtime,bound,meta,clock,active,reviewed=True)
        if s.plan.requested_port is not None:
            gate_runtime=StockCutoverRuntime(runtime,stock)
    eg=GuestExecutor(ad,bound.keys["command"],bound.keys["witness"],Journal(WORK/"gate.sqlite"),gate_runtime,True)
    keep=None if s.plan.requested_port is not None else SignedKeep22Stage(
        WORK/"keep22.sqlite",s,stock if stock is not None else ConcreteKeep22(runtime,clock),reviewed=True)
    return eg,keep,runtime,meta
