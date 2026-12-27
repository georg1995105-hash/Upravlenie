"""GitHub-hosted Android radio probe; no production backend, signing or owner data.

The ordinary fixture remains permissionless. This dedicated, disposable fixture
uses only the network-observation permission subset of the actual manifest and
the existing in-process fake native API. No endpoint or account is provisioned.
"""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from xml.etree import ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
if __name__ == '__main__':
    if len(sys.argv)!=2 or os.environ.get('RUNNER_ENVIRONMENT')!='github-hosted':
        raise SystemExit('Pass an output directory on a GitHub-hosted runner')
    output=Path(sys.argv[1]).resolve()
    app=ET.parse(ROOT/'android/AndroidManifest.xml').getroot()
    name='{http://schemas.android.com/apk/res/android}name'
    allow={'android.permission.INTERNET','android.permission.ACCESS_NETWORK_STATE'}
    selected=sorted(k for item in app.findall('uses-permission') if (k:=item.get(name)) in allow)
    with tempfile.TemporaryDirectory(prefix='upravlenie-radio-check-') as tmp:
        staged=Path(tmp)
        shutil.copytree(ROOT/'android',staged/'android')
        shutil.copytree(ROOT/'management/app',staged/'management/app')
        (staged/'management/node_modules').symlink_to(ROOT/'management/node_modules',target_is_directory=True)
        helper=staged/'android/src/build_profile.py'
        code=helper.read_text()
        anchor='        manifest=ET.tostring(tree,encoding="utf-8")'
        assert code.count(anchor)==1,'fixture generation changed; review isolated test'
        insert='\n'.join('        tree.insert(0, ET.Element("uses-permission",{'+repr(name)+':'+repr(k)+'}))' for k in selected)
        helper.write_text(code.replace(anchor,insert+'\n'+anchor))
        subprocess.run([sys.executable,'-IB',str(staged/'android/tests/build_emulator_fixture.py'),str(output)],cwd=staged,check=True)
