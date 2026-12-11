#!/usr/bin/env node
/* v2_deploy.mjs — deploy the exp.abi interface (PigTraceV2) on the fork/testnet EVM behind a
 * fresh EIP-1167 proxy, mint pigs with EXPLICIT ids to both destinations, and verify. */
import fs from "fs";
import { execFileSync } from "child_process";
import { ethers } from "/root/NFT-Toolbox/node_modules/ethers/lib/index.js";
const KEY="1234567890abcdef".repeat(4), A="47768";
const LEDGER=new ethers.Wallet("0x"+KEY).address.toLowerCase();
const SK=new ethers.Wallet("0x"+KEY)._signingKey();
const TYX5="0xf75a371476c5e6822adf2deef66ca473eecc52d2";
const TWSB="0xe54b5010a1d1a1493000231e238ea69d895fe055";
const rpc=(b)=>JSON.parse(execFileSync("curl",["-s","-m","15","-X","POST",`http://127.0.0.1:${A}`,"-H","content-type: application/json","-d",JSON.stringify(b)],{encoding:"utf8"}));
const hex=(n)=>(n<=0n?"0x":"0x"+(n.toString(16).length%2?"0":"")+n.toString(16));
const b64n=(v)=>{if(!v)return 0n;const s=v.toString();if(/^0x/.test(s))return BigInt(s);if(/^[0-9]+$/.test(s))return BigInt(s);const dh=Buffer.from(s,"latin1").toString("hex");if(/^[0-9a-f]+$/.test(dh))return BigInt("0x"+dh);const b=Buffer.from(s+"===","base64").toString("hex");return BigInt("0x"+(b||dh))||BigInt(dh);};
const hx=(x)=>{let h=ethers.BigNumber.from(x).toHexString().replace(/^0x/,"");h=h.replace(/^0+/,"")||"0";if(h.length%2)h="0"+h;return h;};
let L=null;
const nonce=()=>b64n(rpc({jsonrpc:"2.0",id:1,method:"eth_getTransactionCount",params:[LEDGER,"pending"]}).result);
const codeAt=(a)=>rpc({jsonrpc:"2.0",id:1,method:"eth_getCode",params:[a,"latest"]}).result;
const send=(to,data)=>{if(L===null)L=nonce();const n=L;const u=[hex(n),"0x01","0x060000",to?to:"0x","0x",data];
 const sig=SK.signDigest(ethers.utils.keccak256(ethers.utils.RLP.encode(u)));
 const N=ethers.BigNumber.from("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
 let S=ethers.BigNumber.from(sig.s);let rec=sig.recoveryParam;if(S.gt(N.div(2))){S=N.sub(sig.s);rec=rec===0?1:0;}
 const tx=ethers.utils.RLP.encode(u.concat([hex(rec+27),"0x"+hx(sig.r),"0x"+hx(S)]));
 const r=rpc({jsonrpc:"2.0",id:1,method:"eth_sendRawTransaction",params:[tx]});
 if(r.error){L=null;throw new Error(JSON.stringify(r.error));}L=n+1n;return r.result;};
const rcpt=(h)=>{for(let i=0;i<25;i++){const r=rpc({jsonrpc:"2.0",id:1,method:"eth_getTransactionReceipt",params:[h]}).result;if(r)return r;execFileSync("sleep",["2"]);}return null;};
const iface=new ethers.utils.Interface(JSON.parse(fs.readFileSync("/tmp/v2out/PigTraceV2.abi","utf8")));
const call=async(fn,args)=>{const r=rpc({jsonrpc:"2.0",id:1,method:"eth_call",params:[{to:PROXY,data:iface.encodeFunctionData(fn,args)},"latest"]});
  if(!r.result||r.result==="0x")return "EMPTY";try{return iface.decodeFunctionResult(fn,r.result).toString();}catch(e){return r.result;}};
let PROXY;
const STATE="/root/finish/v2_deployment.json";
if(fs.existsSync(STATE)){
  const st=JSON.parse(fs.readFileSync(STATE,"utf8")); PROXY=st.proxy;
  console.log("reusing PigTraceV2 proxy @",PROXY);
} else {
  const n=nonce();
  const impl=ethers.utils.getContractAddress({from:LEDGER,nonce:ethers.BigNumber.from(n.toString())}).toLowerCase();
  const proxy=ethers.utils.getContractAddress({from:LEDGER,nonce:ethers.BigNumber.from((n+1n).toString())}).toLowerCase();
  const bin="0x"+fs.readFileSync("/tmp/v2out/PigTraceV2.bin","utf8").trim();
  const initCode="0x3d602d80600a3d3981f3363d3d373d3d3d363d73"+impl.slice(2)+"5af43d82803e903d91602b57fd5bf3";
  console.log("deploying PigTraceV2 -> impl",impl,"proxy",proxy);
  send(null,bin); send(null,initCode);
  await new Promise(r=>setTimeout(r,4000));
  console.log("  code: impl", (codeAt(impl).length-2)/2, "B | proxy", (codeAt(proxy).length-2)/2, "B");
  PROXY=proxy;
  fs.writeFileSync(STATE,JSON.stringify({impl,proxy},null,2));
}
const doTx=async(label,data)=>{const h=send(PROXY,data);const r=rcpt(h);
  console.log(`  ${label}: block ${r?.blockNumber} status ${r?.status} logs ${(r?.logs||[]).length}`);
  for(const l of (r?.logs||[])){
    try{const d=iface.parseLog({topics:l.topics.map(t=>"0x"+Buffer.from(t,"base64").toString("hex")),data:"0x"+Buffer.from(l.data,"base64").toString("hex")});
      console.log(`      ${d.name}(${d.args.map(String).join(", ").slice(0,110)})`);}catch(e){}}
  return r;};
// setter + mints with explicit ids
await doTx("setStateValue(42,4242)", iface.encodeFunctionData("setStateValue",[42,4242]));
await doTx("creatPig(id 100 -> EOA)", iface.encodeFunctionData("creatPig",[1,100,2,7,100]));
await doTx("creatPig(id 101 -> EOA)", iface.encodeFunctionData("creatPig",[2,200,3,8,101]));
if (!process.env.SKIP_GATE_TOKEN) await doTx("creatPig(id 200 -> EOA, the merge gate token)", iface.encodeFunctionData("creatPig",[3,300,4,9,200]));
await doTx("transferPigInfo(100 -> TYX5)", iface.encodeFunctionData("transferPigInfo",[LEDGER,TYX5,100,"buyer","seller","shasta",30900000000n,42]));
await doTx("transferPigInfo(101 -> TWSB)", iface.encodeFunctionData("transferPigInfo",[LEDGER,TWSB,101,"buyer","seller","fork",19100000000n,42]));
console.log("\n  state:");
console.log("    getCurrentIndex =", await call("getCurrentIndex",[]));
console.log("    getStateValue    =", await call("getStateValue",[]));
console.log("    pigToOwner(100)  =", await call("pigToOwner",[100]));
console.log("    pigToOwner(101)  =", await call("pigToOwner",[101]));
