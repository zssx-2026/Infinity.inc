const fs = require("fs");
const p = "work/probe-chrome-truth.ps1";
let s = fs.readFileSync(p, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
if (s.indexOf("INFINITY_SHELL_PROBE_PROFILE") < 0) {
  const anchor = "Remove-Item Env:\\INFINITY_SHELL_PROBE_QUERY -ErrorAction SilentlyContinue";
  const add = "\$profileDir = Join-Path \$PSScriptRoot 'probe-profile-fresh'" + "\n" +
    "if (Test-Path \$profileDir) { Remove-Item \$profileDir -Recurse -Force }" + "\n" +
    "\$env:INFINITY_SHELL_PROBE_PROFILE = \$profileDir" + "\n";
  s = s.replace(anchor, add + anchor);
}
s = s.replace(/\n/g, "\r\n");
fs.writeFileSync(p, "\uFEFF" + s, "utf8");
console.log("bom+crlf ok, profile env:", s.indexOf("INFINITY_SHELL_PROBE_PROFILE") >= 0);