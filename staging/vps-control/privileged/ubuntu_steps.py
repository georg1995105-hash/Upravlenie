"""Fixed Ubuntu execution surface. Building/importing this file cannot run a command."""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass

from command_gate import require, Blocked

BASE=("ufw","fail2ban","ca-certificates","curl","gnupg","openssl")
APT="/usr/bin/apt-get"
SYSTEMCTL="/usr/bin/systemctl"
SSHD="/usr/sbin/sshd"
UFW="/usr/sbin/ufw"
FAIL2BAN="/usr/bin/fail2ban-client"
RUNDIR="/var/lib/phantom-vps-prep"
KEYRING="/usr/share/keyrings/ubuntu-archive-keyring.gpg"
# Ubuntu-only scoped indexes; never fall back to a PPA or a machine's custom source list.
UBUNTU_SOURCES="""Types: deb
URIs: https://archive.ubuntu.com/ubuntu/
Suites: noble noble-updates
Components: main universe
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: https://security.ubuntu.com/ubuntu/
Suites: noble-security
Components: main universe
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
"""
APT_SETTINGS=(
    "-o",f"Dir::Etc::sourcelist={RUNDIR}/ubuntu.sources","-o","Dir::Etc::sourceparts=-",
    "-o",f"Dir::State::lists={RUNDIR}/apt-lists",
    "-o","APT::Get::AllowUnauthenticated=false","-o","Acquire::AllowInsecureRepositories=false",
    "-o","Acquire::AllowDowngradeToInsecureRepositories=false","-o","Acquire::Check-Valid-Until=true",
    "-o","Acquire::https::Verify-Peer=true","-o","Acquire::https::Verify-Host=true",
    "-o","DPkg::Lock::Timeout=0",
)
MODES=frozenset({"ssh.service","ssh.socket"})
PKG=re.compile(r"[a-z0-9][a-z0-9.+-]{0,80}(?::amd64)?\Z")
VERSION=re.compile(r"[0-9][A-Za-z0-9.+:~_-]{0,99}\Z")
SUITE=re.compile(r"\bUbuntu:24\.04/noble(?:-updates|-security)?\b")


def validate_noble(os_release,arch):
    require(arch=="amd64","unsupported_architecture")
    fields={}
    for l in os_release.splitlines():
        m=re.fullmatch(r'(ID|VERSION_ID|VERSION_CODENAME)=(?:"([a-z0-9.]+)"|([a-z0-9.]+))',l)
        if m:
            require(m[1] not in fields,"unrecognized_os")
            fields[m[1]]=m[2] or m[3]
    require(fields=={"ID":"ubuntu","VERSION_ID":"24.04","VERSION_CODENAME":"noble"},"unsupported_linux_baseline")


@dataclass(frozen=True)
class Plan:
    versions: tuple[str,...]
    digest: str


# Noble's solver can show temporary dependency gaps during an ordered
# upgrade. Only accept native references resolved by this same transaction.
INSTALL_ROW=re.compile(r"Inst (\S+)(?: \[(\S+)\])? \((\S+) ([^()]+)\)(?: \[((?:[a-z0-9][a-z0-9.+-]{0,80}:amd64 )*)\])?")

APT_SUMMARY=re.compile(r"(\d+) upgraded, (\d+) newly installed, (\d+) to remove and (\d+) not upgraded\.")

def parse_plan(stdout,*,official_sources_verified):
    require(official_sources_verified is True,"unverified_apt_sources")
    require(type(stdout) is str and len(stdout)<500_000,"unreadable_apt_plan")
    pinned={}
    transient=set()
    configured=set()
    expected_count=None
    for line in stdout.splitlines():
        if line.startswith(("Remv ","Purg ","Conf-","Del ")):raise Blocked("apt_destructive_transaction")
        m=APT_SUMMARY.fullmatch(line)
        if m:
            require(int(m[3])==0,"apt_destructive_transaction")
            require(expected_count is None,"unreadable_apt_plan")
            expected_count=int(m[1])+int(m[2])
        conf=re.fullmatch(r"Conf (\S+) \((\S+) [^()]+\)",line)
        if conf:configured.add((conf[1].removesuffix(":amd64"),conf[2]))
        if not line.startswith("Inst "):continue
        row=INSTALL_ROW.fullmatch(line)
        require(row is not None,"unreadable_apt_plan")
        pkg,installed,version,metadata,gaps=row.groups()
        transient.update(x.removesuffix(":amd64") for x in (gaps or "").split())
        require(PKG.fullmatch(pkg) and VERSION.fullmatch(version) and pkg not in pinned,"unreadable_apt_plan")
        # This is corroboration, not a substitute for the signed isolated apt indexes.
        require(SUITE.search(metadata) and ("[amd64]" in metadata or "[all]" in metadata),
                "unverified_apt_origin")
        require(not installed or VERSION.fullmatch(installed),"unreadable_apt_plan")
        pinned[pkg]=version
    for pkg in transient:
        ver=pinned.get(pkg,pinned.get(pkg+":amd64"))
        require((pkg,ver) in configured,"apt_unresolved_dependency")
    require(len(pinned)==expected_count,"unreadable_apt_plan")
    versions=tuple(sorted(k+"="+v for k,v in pinned.items()))
    return Plan(versions,hashlib.sha256(json.dumps(versions,separators=(",",":")).encode()).hexdigest())

def pending_updates(run,verified_indexes):
    """Measure upgrades against the authenticated guest catalog, without downloading or installing."""
    for component in ("main","universe"):
        stem="security.ubuntu.com_ubuntu_dists_noble-security_"+component+"_binary-amd64_Packages"
        require(any(name==stem or name in (stem+".lz4",stem+".xz",stem+".gz")
                    for name in verified_indexes),"missing_security_index")
    raw=run((APT,*APT_SETTINGS,"-s","--no-remove","--with-new-pkgs","upgrade"))
    plan=parse_plan(raw,official_sources_verified=True)
    # A package held back by the solver has no Inst line to classify.
    require(all(m[4]=="0" for line in raw.splitlines() if (m:=APT_SUMMARY.fullmatch(line))),
            "unclassified_held_packages")
    security=set()
    for line in raw.splitlines():
        if line.startswith("Inst "):
            row=INSTALL_ROW.fullmatch(line)
            if re.search(r"\bUbuntu:24\.04/noble-security\b",row[4]):
                security.add(row[1]+"="+row[3])
    return security, set(plan.versions)-security


class FixedUbuntu:
    """Production-compatible fixed argv, but adapter installation/entry is not wired.
    The trusted Runner must set a minimal environment, timeout and output limits.
    """
    def __init__(self,run):
        self.run=run

    def refresh_isolated_catalog(self):
        return self.run((APT,*APT_SETTINGS,"update"))

    def simulate(self,*,verified):
        upgrade=self.run((APT,*APT_SETTINGS,"-s","--no-remove","--with-new-pkgs","upgrade"))
        candidates=parse_plan(upgrade,official_sources_verified=verified)
        sample=self.run((APT,*APT_SETTINGS,"-s","--no-remove","--no-install-recommends",
                         "install",*BASE,*candidates.versions))
        plan=parse_plan(sample,official_sources_verified=verified)
        require(set(candidates.versions)<=set(plan.versions),"apt_plan_changed")
        # Debian's standard dpkg comparator: no lexical comparisons of versions.
        for line in sample.splitlines():
            if not line.startswith("Inst "):continue
            row=INSTALL_ROW.fullmatch(line)
            old,new=row[2],row[3]
            if old:
                self.run(("/usr/bin/dpkg","--compare-versions",new,"ge",old))
        return plan

    def apply_exact(self,plan,*,verified,staging_gate):
        require(staging_gate is True,"apt_not_approved")
        observed=self.simulate(verified=verified)
        require(observed==plan,"apt_plan_changed")
        if not plan.versions:return
        # A second exact simulation must show no implicit additions or changes.
        final=self.run((APT,*APT_SETTINGS,"-s","--no-remove","--no-install-recommends",
                        "install",*plan.versions))
        require(parse_plan(final,official_sources_verified=verified)==plan,"apt_plan_changed")
        self.run((APT,*APT_SETTINGS,"-y","--no-remove","--no-install-recommends","install",*plan.versions))

    def arm_timer(self):
        self.run((SYSTEMCTL,"daemon-reload"))
        self.run((SYSTEMCTL,"start","phantom-vps-rollback.timer"))
        self.run((SYSTEMCTL,"is-active","--quiet","phantom-vps-rollback.timer"))

    def guarded_ssh(self,mode):
        require(mode in MODES,"unsupported_ssh_mode")
        self.run((SSHD,"-t"))
        self.run((SYSTEMCTL,"daemon-reload"))
        self.run((SYSTEMCTL,"restart",mode))
        self.run((SYSTEMCTL,"is-active","--quiet",mode))

    def verify_fail2ban(self):
        self.run((FAIL2BAN,"-t"))
        self.run((SYSTEMCTL,"restart","fail2ban.service"))
        self.run((FAIL2BAN,"status","sshd"))

    def restore_runtime(self,*,old_firewall_enabled,mode):
        self.guarded_ssh(mode)
        if old_firewall_enabled is True:
            self.run((UFW,"reload"))
        elif old_firewall_enabled is False:
            self.run((UFW,"--force","disable"))
        else:raise Blocked("unknown_baseline")
