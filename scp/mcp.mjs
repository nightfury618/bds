import fs from "fs";
const url = "https://api.circle.com/v1/codegen/mcp";
const tok = (fs.readFileSync("/root/circle.txt", "utf8").match(/CIRCLE_API_TOKEN\s*=\s*(\S+)/) || [])[1];
async function rpc(method, params, sid) {
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${tok}` };
  if (sid) headers["mcp-session-id"] = sid;
  const r = await fetch(url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: Date.now() % 100000, method, params }) });
  const text = await r.text(); const out = [];
  for (const line of text.split("\n")) { const t = line.trim();
    if (t.startsWith("data:")) { try { out.push(JSON.parse(t.slice(5).trim())); } catch {} }
    else if (t.startsWith("{")) { try { out.push(JSON.parse(t)); } catch {} } }
  return { msgs: out, sid: r.headers.get("mcp-session-id") };
}
const init = await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "kimi", version: "1" } });
await rpc("notifications/initialized", {}, init.sid);
const tool = process.argv[2];
const args = JSON.parse(process.argv[3] || "{}");
const res = await rpc("tools/call", { name: tool, arguments: args }, init.sid);
if (res.msgs[0]?.error) { console.log("ERROR:", JSON.stringify(res.msgs[0].error).slice(0,1000)); process.exit(1); }
const txt = (res.msgs[0]?.result?.content || []).map(c => c.text || "").join("\n");
console.log(txt);
