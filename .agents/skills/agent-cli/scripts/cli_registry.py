"""Local, declarative CLI plugins. Registration never starts a provider."""
import json
import os
from pathlib import Path
import re
import shutil
import tempfile


SCHEMA = "agent-cli/v1"
TEMPLATES = Path(__file__).resolve().parents[1] / "assets" / "plugins"
FIELDS = {"schema", "name", "protocol", "args", "timeout", "env"}
RUNTIME = {"PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR",
           "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL", "PATHEXT", "HOMEDRIVE", "HOMEPATH"}


def require(b_valid, reason):
    if not b_valid:
        raise ValueError(reason)


def identifier(value):
    require(isinstance(value, str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,62}", value), "invalid id")
    require(not re.fullmatch(r"con|prn|aux|nul|com[1-9]|lpt[1-9]", value), "reserved id")
    return value


def local_path(root, *parts):
    root = Path(root).resolve(strict=True)
    require(root.is_dir(), "workspace must be a directory")
    path = root.joinpath(".agent-cli", *parts)
    require(path.resolve() == path, "redirected local plugin or candidate path")
    return path


def registry_path(name):
    return local_path(Path.cwd(), "plugins", identifier(name) + ".json")


def validate_manifest(data, name):
    require(isinstance(data, dict) and set(data) == FIELDS, "invalid plugin fields")
    require(data["schema"] == SCHEMA, "plugin version mismatch")
    require(data["name"] == name, "plugin name mismatch")
    require(data["protocol"] in ("text", "json", "agy-stream"), "unsupported protocol")
    require(type(data["timeout"]) is int and 1 <= data["timeout"] <= 1800, "timeout must be 1..1800 s")
    require(isinstance(data["args"], list), "invalid args")
    require(isinstance(data["env"], list), "invalid env")
    for arg in data["args"]:
        require(isinstance(arg, str) and "\x00" not in arg, "invalid argument")
        require("{model}" not in arg or arg == "{model}", "model must be a separate argument")

    for key in data["env"]:
        require(isinstance(key, str) and re.fullmatch("[A-Za-z_][A-Za-z_0-9]*", key), "invalid environment key")


def executable(value):
    path = Path(value)
    require(path.is_absolute(), "specify an absolute executable path")
    path = path.resolve(strict=True)
    require(path.is_file() and os.access(path, os.X_OK), "CLI not executable")
    if os.name == "nt":
        require(path.suffix.lower() == ".exe", "use an .exe or its interpreter, not a shell wrapper")

    return str(path)


def registered(name):
    path = registry_path(name)
    require(path.is_file(), "plugin not registered")
    data = json.loads(path.read_text(encoding="utf-8"))
    require(isinstance(data, dict) and "executable" in data, "invalid registration")
    binary = data.pop("executable")
    validate_manifest(data, name)
    require(isinstance(binary, str), "invalid executable")
    return {**data, "executable": executable(binary)}


def bindings(items):
    result = {}
    for item in items:
        name, separator, value = item.partition("=")
        identifier(name)
        if separator:
            require(value, "empty CLI or plugin path")

        require(name not in result, "duplicate name")
        result[name] = value

    return result


def template(name, sources):
    path = TEMPLATES / (name + ".json")
    if name in sources:
        path = Path(sources[name])
        require(path.is_file(), "missing explicit plugin template")

    if path.is_file():
        plugin = json.loads(path.read_text(encoding="utf-8-sig"))
    else:
        plugin = {"schema": SCHEMA, "name": name, "protocol": "text", "args": [], "timeout": 120, "env": []}

    validate_manifest(plugin, name)
    return plugin


def save_plugin(target, data):
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, delete=False) as stream:
        pending = Path(stream.name)
        json.dump(data, stream, ensure_ascii=False, indent=2)

    try:
        pending.replace(target)
    finally:
        pending.unlink(missing_ok=True)


def resolve_plugin(name, command, sources, b_replace):
    existing = {}
    if registry_path(name).exists() and not b_replace:
        existing = registered(name)

    if existing and name not in sources:
        plugin = existing.copy()
    else:
        plugin = template(name, sources)

    if not command:
        command = existing.get("executable") or shutil.which(name)

    require(command, "CLI not found: " + name + " (use --cli name=absolute-path)")
    plugin["executable"] = executable(command)
    if existing:
        require(existing == plugin, "registration differs, inspect before --replace")

    return plugin


def initialize(options):
    commands = bindings(options.cli)
    sources = bindings(options.plugin)
    require(sources.keys() <= commands.keys(), "--plugin must match a requested --cli")
    planned = {}
    for name, command in commands.items():
        target = registry_path(name)
        plugin = resolve_plugin(name, command, sources, options.b_replace)
        if options.b_replace or not target.exists():
            planned[target] = plugin

    for target, plugin in planned.items():
        save_plugin(target, plugin)

    return {"registered": list(commands), "updated": [path.stem for path in planned],
            "directory": str(local_path(Path.cwd(), "plugins"))}


def inventory():
    result = []
    for path in sorted(local_path(Path.cwd(), "plugins").glob("*.json")):
        try:
            plugin = registered(path.stem)
            result.append({"name": path.stem, "executable": plugin["executable"],
                           "protocol": plugin["protocol"], "needs_model": "{model}" in plugin["args"]})
        except (OSError, ValueError):
            result.append({"name": path.stem, "status": "unavailable"})

    return {"plugins": result}


def environment(plugin):
    allowed = RUNTIME.union(plugin["env"])
    return {key: value for key, value in os.environ.items() if key.upper() in RUNTIME or key in allowed}
