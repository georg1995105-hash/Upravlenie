import datetime as dt
import os
import dataclasses
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from command_gate import accept_grant, Blocked
from test_source import NOW, HOST, NEW, sign, grant, ticket, answer, SAMPLE
from noble_runtime import Assets, Facts, SSH, SOCKET, JAIL, U4, U6, UCONF
from noble_linux_tools import LocalRunner, ufw_has_exact_ssh_rules
from watchdog import ScopeFiles, RollbackStore, MANAGED
from runtime_state import assemble_reviewed

SOURCES=("192.0.2.44/32","2001:db8:20::2/128")
OS='ID=ubuntu\nVERSION_ID="24.04"\nVERSION_CODENAME=noble\n'
MODE="ssh.socket"


def provider(key, **overrides):
    doc=dict(**HOST,observation="no_provider_firewall",source="authenticated_provider_console",
             issued=NOW-1,expires=NOW+150)
    doc.update(overrides)
    return sign(key,"vps-provider-firewall-v1",doc)


def plan(ports):
    lines=("PasswordAuthentication no","KbdInteractiveAuthentication no","PubkeyAuthentication yes",
           "PermitRootLogin no","AuthenticationMethods publickey")
    data={SSH:(0o644,("\n".join((*lines,*(f"Port {p}" for p in ports)))+"\n").encode()),
          SOCKET:(0o644,("[Socket]\nListenStream=\n"+"\n".join(f"ListenStream=127.0.0.1:{p}" for p in ports)+"\n").encode()),
          JAIL:(0o644,("[sshd]\nport = "+",".join(map(str,ports))+"\nbackend = systemd\nmaxretry = 5\nbantime.maxtime = 1d\n").encode()),
          UCONF:(0o644,b"ENABLED=yes\n")}
    for file,anyaddr,src in ((U4,"0.0.0.0/0",SOURCES[0]),(U6,"::/0",SOURCES[1])):
        region="\n".join(f"### tuple ### allow tcp {p} {anyaddr} any {src} in\n"
                          f"-A ufw-user-input -p tcp --dport {p} -s {src} -j ACCEPT" for p in ports)
        data[file]=(0o644,("*filter\n:ufw-user-input - [0:0]\n### RULES ###\n"+
                          region+"\n### END RULES ###\nCOMMIT\n").encode())
    return data


class FakeUbuntu:
    def __init__(self,files):
        self.files=files
        self.commands=[]
        self.listens=frozenset({22})
        self.distro=OS
        self.broke=False
        self.reload_error=False
        self.timer=False

    def facts(self):
        return Facts(HOST["owner"],HOST["instance"],HOST["ip"],HOST["fingerprint"],self.distro,"amd64",
                     "11111111-2222-3333-4444-555555555555",True,False,MODE,True,True,True,True,True,True,
                     True,self.listens,(2*1024**3,3*1024**3,1024**3),(16000,20000,21000))

    def __call__(self,argv,**kwargs):
        self.commands.append(argv)
        binary=argv[0]
        if argv==("/usr/bin/fail2ban-client","ping"):
            return SimpleNamespace(returncode=0,stdout=b"Server replied: pong\n")
        if argv==("/usr/bin/fail2ban-client","status","sshd"):
            return SimpleNamespace(returncode=0,stdout=b"Status for the jail: sshd\n")
        if binary.endswith("apt-get"):
            return SimpleNamespace(returncode=0,stdout=SAMPLE.encode())
        if binary.endswith("sshd") and argv[1:]==("-T",):
            return SimpleNamespace(returncode=0,stdout=self.files.read(SSH)[1].lower())
        if argv==("/usr/bin/systemctl","restart",MODE):
            self.listens=frozenset(int(l[5:]) for l in self.files.read(SSH)[1].decode().splitlines() if l.startswith("Port "))
        if argv==("/usr/bin/systemctl","enable","--now","phantom-vps-rollback.timer"):
            self.timer=True
        if argv==("/usr/bin/systemctl","disable","--now","phantom-vps-rollback.timer"):
            self.timer=False
        if argv==("/usr/bin/systemctl","is-active","--quiet","phantom-vps-rollback.timer") and not self.timer:
            return SimpleNamespace(returncode=2,stdout=b"")
        if argv==("/usr/bin/systemctl","show","phantom-vps-rollback.timer","--property=NextElapseUSecRealtime","--value"):
            timestamp=dt.datetime.fromtimestamp(NOW+1200,dt.timezone.utc).strftime("%a %Y-%m-%d %H:%M:%S UTC")
            return SimpleNamespace(returncode=0,stdout=(timestamp+"\n").encode())
        if argv==("/usr/sbin/ufw","status","numbered"):
            rows=[]
            for port in sorted(self.listens):
                for i,s in enumerate(SOURCES):
                    src=s.split("/")[0]
                    rows.append(f"[ {len(rows)+1}] {port}/tcp"+(" (v6)" if i else "")+f" ALLOW IN {src}")
            if self.broke:rows.append("[ 19] 443/tcp ALLOW IN 0.0.0.0/0")
            return SimpleNamespace(returncode=0,stdout=("Status: active\n\n To Action From\n -- ------ ----\n"+"\n".join(rows)).encode())
        if argv==("/usr/sbin/ufw","reload") and self.reload_error:
            return SimpleNamespace(returncode=2,stdout=b"")
        return SimpleNamespace(returncode=0,stdout=b"")


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        home=Path(self.tmp.name)
        self.root=home/"guest";self.root.mkdir(mode=0o700)
        self.storage=home/"state";self.storage.mkdir(mode=0o700)
        self.sys=self.root/"etc/systemd/system";self.sys.mkdir(parents=True)
        self.files=ScopeFiles(self.root)
        self.baseline=plan((22,))
        for k,v in self.baseline.items():self.files.write(k,v)
        self.assets=Assets(self.baseline,plan((22,NEW)),plan((NEW,)),SOURCES,MODE)
        self.proc=FakeUbuntu(self.files)
        self.command=Ed25519PrivateKey.generate()
        self.verifier=Ed25519PrivateKey.generate()
        self.provider=Ed25519PrivateKey.generate()
        self.admission=accept_grant(grant(self.command),self.command.public_key(),now=NOW)
        self.aptfiles=SimpleNamespace(verify=lambda:True)
        self.clock=NOW

    def assembled(self,evidence=None,assets=None):
        return assemble_reviewed(admission=self.admission,command_key=self.command.public_key(),
            verifier_key=self.verifier.public_key(),provider_key=self.provider.public_key(),
            provider_evidence=evidence or provider(self.provider),observe=self.proc.facts,attest=lambda _:True,
            assets=assets or self.assets,root=self.root,workdir=self.storage,systemd_dir=self.sys,
            disk_proof=lambda *_:True,apt_files=self.aptfiles,approved=True,invoke=self.proc,fixture=True,
            clock=lambda:self.clock)

    def act(self,r,op,proof=None):
        return r.execute(ticket(self.command,op,proof),proof=proof,now=self.clock)

    def dual(self,r):
        for op in ("inspect","plan","arm","apply_packages","dual_ssh"):
            self.act(r,op)

    def test_exact_runtime_path_preserves_22_then_requires_independent_proof(self):
        r=self.assembled()
        self.dual(r)
        self.assertEqual(self.proc.listens,{22,NEW})
        self.assertTrue(self.proc.timer)
        with self.assertRaises(Blocked):self.act(r,"close_guest_22")
        self.assertEqual(self.proc.listens,{22,NEW})
        self.act(r,"close_guest_22",answer(self.verifier,"close_guest_22"))
        self.assertEqual(self.proc.listens,{NEW})
        self.assertEqual(self.act(r,"finalize",answer(self.verifier,"finalize")),"committed")
        self.assertFalse(self.proc.timer)
        self.assertTrue(any(x[:2]==("/usr/sbin/iptables-restore","--test") for x in self.proc.commands))

    def _assert_external_stops(self,label):
        r=self.assembled(provider(self.provider,observation=label))
        with self.assertRaisesRegex(Blocked,"provider_firewall_unmanaged"):
            self.act(r,"inspect")
        self.assertEqual(self.proc.commands,[])
        self.assertEqual(self.proc.listens,{22})
        self.assertFalse(self.proc.timer)

    def test_external_provider_unknown_stops_before_read_or_write(self):
        self._assert_external_stops("unknown")

    def test_external_provider_controlled_elsewhere_stops(self):
        self._assert_external_stops("provider_managed")

    def test_wrong_provider_signer_or_stale_evidence_no_apt(self):
        for packet in (provider(self.command),provider(self.provider,expires=NOW)):
            with self.assertRaises(Blocked):self.act(self.assembled(packet),"inspect")
        self.assertEqual(self.proc.commands,[])

    def test_port22_recovers_after_interrupted_control_and_old_path_verified(self):
        r=self.assembled()
        self.dual(r)
        self.act(r,"close_guest_22",answer(self.verifier,"close_guest_22"))
        self.assertEqual(self.proc.listens,{NEW})
        self.clock+=1201
        r.local_timer()
        self.assertEqual(self.proc.listens,{22})
        self.assertEqual(r.host.storage.watchdog.read()["state"],"restored")

    def test_reject_ufw_candidate_adding_unrelated_opening_before_any_apt(self):
        changed=dict(self.assets.dual)
        changed[U4]=(0o644,changed[U4][1].replace(b"COMMIT\n",b"-A ufw-user-input -j ACCEPT\nCOMMIT\n"))
        r=self.assembled(assets=dataclasses.replace(self.assets,dual=changed))
        with self.assertRaisesRegex(Blocked,"unmanaged_ufw_content_changed"):
            self.act(r,"inspect")
        self.assertEqual(self.proc.commands,[])

    def test_unrelated_open_ufw_port_refuses_before_packages(self):
        r=self.assembled()
        self.proc.broke=True
        with self.assertRaisesRegex(Blocked,"ufw_baseline_not_verified"):
            self.act(r,"inspect")
        self.assertFalse(any(c[0].endswith("apt-get") for c in self.proc.commands))
        self.assertEqual(self.proc.listens,{22})
        self.assertFalse(self.proc.timer)

    def test_wrong_distro_stops_no_apt(self):
        self.proc.distro='ID=debian\nVERSION_ID=13\n'
        r=self.assembled()
        with self.assertRaisesRegex(Blocked,"unsupported_linux_baseline"):self.act(r,"inspect")
        self.assertEqual(self.proc.commands,[])

    def test_local_runner_no_shell_no_arbitrary_ufw_or_apt(self):
        r=LocalRunner(approved_runtime=True,fixture=True,invoke=self.proc)
        for args in (("/bin/sh","-c","id"),("/usr/sbin/ufw","allow","443"),
                     ("/usr/bin/apt-get","--allow-unauthenticated","install","curl"),
                     ("/usr/sbin/iptables-restore",)):
            with self.assertRaises(Blocked):r(args)
        with self.assertRaises(Blocked):
            LocalRunner(invoke=self.proc)(("/usr/sbin/sshd","-t"))
        self.assertFalse(self.proc.commands)

    def test_verified_ufw_readback_not_loose_text_matching(self):
        ok="Status: active\n To Action From\n -- ------ ----\n[ 1] 22/tcp ALLOW IN 192.0.2.44\n[ 2] 22/tcp (v6) ALLOW IN 2001:db8:20::2\n"
        self.assertTrue(ufw_has_exact_ssh_rules(ok,{22},SOURCES))
        self.assertFalse(ufw_has_exact_ssh_rules(ok+"[ 3] 443/tcp ALLOW IN 0.0.0.0/0\n",{22},SOURCES))
        self.assertFalse(ufw_has_exact_ssh_rules(ok.replace("ALLOW IN","DENY IN"),{22},SOURCES))
