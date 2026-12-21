"""Verify the shipped WebView UI using the disposable in-process API fixture."""
from pathlib import Path
import re
import subprocess
import sys
import time
from xml.etree import ElementTree as ET


PACKAGE = "pro.veor.upravlenie.fixture"
FP = "SHA256:" + "A" * 43
DUMP = "/data/local/tmp/upravlenie-ui.xml"


def adb(*args, timeout=30):
    return subprocess.check_output(["adb", *map(str, args)], timeout=timeout)


def shell(*args):
    return adb("shell", *args).decode().strip()


def ui():
    shell("uiautomator", "dump", DUMP)
    return ET.fromstring(adb("exec-out", "cat", DUMP)).iter("node")


def label(node):
    return (node.get("text") or node.get("content-desc", "")).strip()


def wait(select, description):
    end = time.monotonic() + 30
    labels = []
    while time.monotonic() < end:
        try:
            nodes = list(ui())
            found = [node for node in nodes if select(node)]
            labels = [label(node) for node in nodes if label(node)]
            if found:
                return found[0]
        except (ET.ParseError, subprocess.SubprocessError):
            pass
        time.sleep(0.5)
    raise AssertionError(f"Android UI did not expose {description!r}. Visible labels: {labels}")


def named(text, enabled=None):
    return wait(lambda n: label(n) == text and (enabled is None or n.get("enabled") == enabled), text)


def action(text):
    return wait(lambda n: label(n) == text and n.get("enabled") == "true"
                and n.get("clickable") == "true", text)


def tap(node):
    x, y, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
    if x >= x2 or y >= y2:
        raise AssertionError(f"Outside viewport: {label(node)}")
    shell("input", "tap", (x + x2) // 2, (y + y2) // 2)


def field(previous, text, replace=False):
    node = wait(lambda n: n.get("class") == "android.widget.EditText" and label(n) == previous, previous)
    tap(node)
    if replace:
        shell("input", "keyevent", "KEYCODE_MOVE_END", *(["KEYCODE_DEL"] * len(previous)))
    shell("input", "text", text)
    shell("input", "keyevent", "KEYCODE_BACK")


def verify(width, height, output):
    shell("am", "force-stop", PACKAGE)
    shell("wm", "size", f"{width}x{height}")
    shell("wm", "density", 160)
    shell("am", "start", "-W", "-n", PACKAGE + "/pro.veor.upravlenie.MainActivity")
    tap(action("+ Сервер"))
    tap(action("Добавить VPS"))
    named("22")
    named("6187")
    field("VPS-001", "VPS-DRAFT")
    field("IPv4 или IPv6", "192.0.2.4")
    field("22", "443", replace=True)
    tap(action("Добавить VPS"))
    named("Порты 443 и 2222 зарезервированы для служб CONTROL.")
    field("443", "22", replace=True)
    tap(action("Добавить VPS"))
    named("Подтвердите SSH-отпечаток")
    tap(action("Изменить параметры"))
    field("VPS-DRAFT", "VPS-FIXTURE", replace=True)
    tap(action("Сохранить параметры"))
    named("VPS-FIXTURE")
    tap(action("Проверить SSH-отпечаток"))
    named(FP)
    named("Подтвердить отпечаток", "false")
    field("SHA256:…", FP)
    tap(action("Подтвердить отпечаток"))
    named("Предоставьте доступ")
    tap(action("Копировать"))
    named("Скопировано")
    tap(action("Проверить доступ"))
    named("Требуется перезагрузка")
    named("1 из 1 этапов завершено")
    named("Новый порт проверен")
    named("Перезагрузите VPS из консоли хостинга.")
    assert not any(label(node) == "Установить ноду" for node in ui())
    tap(action("Проверить перезагрузку"))
    named("Готов к установке ноды")
    tap(action("Установить ноду"))
    named("Нода установлена")
    (output / f"installed-{width}.png").write_bytes(adb("exec-out", "screencap", "-p"))
    shell("input", "keyevent", "KEYCODE_BACK")
    named("VPS-FIXTURE")
    print(f"Android API 37 {width}dp: VPS screens, SSH fingerprint, clipboard, progress, node action")


if __name__ == "__main__":
    apk, evidence = map(Path, sys.argv[1:])
    evidence.mkdir(parents=True, exist_ok=True)
    assert shell("getprop", "ro.build.version.sdk") == "37"
    adb("install", "-r", apk, timeout=60)
    shell("input", "keyevent", "KEYCODE_WAKEUP")
    shell("wm", "dismiss-keyguard")
    for width, height in [(412, 900), (820, 1180)]:
        try:
            verify(width, height, evidence)
        except Exception:
            (evidence / f"failure-{width}.png").write_bytes(adb("exec-out", "screencap", "-p"))
            shell("uiautomator", "dump", DUMP)
            (evidence / f"failure-{width}.xml").write_bytes(adb("exec-out", "cat", DUMP))
            raise
