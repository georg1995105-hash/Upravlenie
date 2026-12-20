import unittest
from command_gate import Blocked
from ubuntu_steps import parse_plan, pending_updates
from fixed_guest_apt_unit import _installed_exactly

SAMPLE="""2 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.
Inst libexample [1] (2 Ubuntu:24.04/noble-security [amd64]) [example:amd64 ]
Inst example [1] (2 Ubuntu:24.04/noble-security [amd64]) []
Conf libexample (2 Ubuntu:24.04/noble-security [amd64])
Conf example (2 Ubuntu:24.04/noble-security [amd64])
"""

class AptUpgrade(unittest.TestCase):
    def test_signed_security_updates_cannot_be_misreported_as_other(self):
        indexes=["security.ubuntu.com_ubuntu_dists_noble-security_"+c+"_binary-amd64_Packages"
                 for c in ("main","universe")]
        def run(args):
            self.assertEqual(args[-4:],("-s","--no-remove","--with-new-pkgs","upgrade"))
            return SAMPLE.replace("noble-security","noble-updates",1)
        self.assertEqual(pending_updates(run,indexes),({"example=2"},{"libexample=2"}))
        with self.assertRaises(Blocked):
            pending_updates(run,indexes[:1])
        for raw in (SAMPLE.replace("0 not upgraded","1 not upgraded"),SAMPLE.replace("2 upgraded","1 upgraded")):
            with self.assertRaises(Blocked):
                pending_updates(lambda _:raw,indexes)

    def test_native_transient_resolved_in_exact_plan(self):
        plan=parse_plan(SAMPLE,official_sources_verified=True)
        self.assertEqual(plan.versions,("example=2","libexample=2"))

    def test_unknown_diagnostics_and_unresolved_remain_blocked(self):
        for raw in (SAMPLE.replace(":amd64 ",":i386 "),SAMPLE.replace("example:amd64","absent:amd64"),
                    SAMPLE.replace("Conf example","Conf other"),SAMPLE.replace("Conf example (2","Conf example (1"),
                    SAMPLE.replace(" []"," [!bad]"),SAMPLE+"Remv example [1]\n"):
            with self.subTest(raw=raw),self.assertRaises(Blocked):
                parse_plan(raw,official_sources_verified=True)

    def test_installed_native_arch_and_exact_version(self):
        pins=("libexample=2","example=2")
        out="libexample:amd64=2:installed\nexample=2:installed\n"
        self.assertTrue(_installed_exactly(pins,out))
        for bad in (out.replace("amd64","arm64"),out.replace("=2","=3"),
                    out.replace("installed","unpacked"),out+out,out.splitlines()[0]):
            self.assertFalse(_installed_exactly(pins,bad))
