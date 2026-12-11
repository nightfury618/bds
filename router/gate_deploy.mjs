#!/usr/bin/env node
/* gate_deploy.mjs — deploy the MergeGate (the NFT-gated merge at the bridge linkage) on the
 * justitia fork EVM, then set its commitHash = its own deploy tx hash (the gk/config "HashId
 * after deployment"), and verify the gate both ways. */
import fs from "fs";
import { execFileSync } from "child_process";
import { ethers } from "/root/NFT-Toolbox/node_modules/ethers/lib/index.js";
const KEY="1234567890abcdef".repeat(4), A="47768";
const LEDGER=new ethers.Wallet("0x"+KEY).address.toLowerCase();
const SK=new ethers.Wallet("0x"+KEY)._signingKey();
const NFT="0xf0ea05f9ce1c373c1049372f401885595d63aefc";   // pigtrace proxy (nested NFT)
const GATE_TOKEN=0;                                        // a token the EOA owns
const rpc=(b)=>JSON.parse(execFileSync("curl",["-s","-m","15","-X","POST",`http://127.0.0.1:${A}`,"-H","content-type: application/json","-d",JSON.stringify(b)],{encoding:"utf8"}));
const hex=(n)=>(n<=0n?"0x":"0x"+(n.toString(16).length%2?"0":"")+n.toString(16));
const b64n=(v)=>{if(!v)return 0n;const s=v.toString();if(/^0x/.test(s))return BigInt(s);if(/^[0-9]+$/.test(s))return BigInt(s);const dh=Buffer.from(s,"latin1").toString("hex");if(/^[0-9a-f]+$/.test(dh))return BigInt("0x"+dh);const b=Buffer.from(s+"===","base64").toString("hex");return BigInt("0x"+(b||dh))||BigInt(dh);};
const hx=(x)=>{let h=ethers.BigNumber.from(x).toHexString().replace(/^0x/,"");h=h.replace(/^0+/,"")||"0";if(h.length%2)h="0"+h;return h;};
let L=null;
const nonce=()=>b64n(rpc({jsonrpc:"2.0",id:1,method:"eth_getTransactionCount",params:[LEDGER,"pending"]}).result);
const send=(to,data)=>{if(L===null)L=nonce();const n=L;const u=[hex(n),"0x01","0x060000",to?to:"0x","0x",data];
 const sig=SK.signDigest(ethers.utils.keccak256(ethers.utils.RLP.encode(u)));
 const N=ethers.BigNumber.from("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
 let S=ethers.BigNumber.from(sig.s);let rec=sig.recoveryParam;if(S.gt(N.div(2))){S=N.sub(sig.s);rec=rec===0?1:0;}
 const tx=ethers.utils.RLP.encode(u.concat([hex(rec+27),"0x"+hx(sig.r),"0x"+hx(S)]));
 const r=rpc({jsonrpc:"2.0",id:1,method:"eth_sendRawTransaction",params:[tx]});
 if(r.error){L=null;throw new Error(JSON.stringify(r.error));}L=n+1n;return r.result;};
const rcpt=(h)=>{for(let i=0;i<25;i++){const r=rpc({jsonrpc:"2.0",id:1,method:"eth_getTransactionReceipt",params:[h]}).result;if(r)return r;execFileSync("sleep",["2"]);}return null;};
const iface=new ethers.utils.Interface(JSON.parse(fs.readFileSync("/tmp/gateout/MergeGate.abi","utf8")));
const call=async(fn,args)=>{const r=rpc({jsonrpc:"2.0",id:1,method:"eth_call",params:[{to:GATE,data:iface.encodeFunctionData(fn,args)},"latest"]});
  if(!r.result||r.result==="0x")return "EMPTY";try{return iface.decodeFunctionResult(fn,r.result).toString();}catch(e){return r.result;}};
let GATE;
const STATE="/root/finish/gate_deployment.json";
if(fs.existsSync(STATE)){const st=JSON.parse(fs.readFileSync(STATE,"utf8"));GATE=st.gate;
  console.log("reusing MergeGate @",GATE);}
else{
  const bin="0x"+fs.readFileSync("/tmp/gateout/MergeGate.bin","utf8").trim();
  const ctor=bin+ethers.utils.defaultAbiCoder.encode(["address","uint256"],[NFT,GATE_TOKEN]).replace(/^0x/,"");
  const addr=ethers.utils.getContractAddress({from:LEDGER,nonce:ethers.BigNumber.from(nonce().toString())}).toLowerCase();
  console.log("deploying MergeGate ->",addr,"(nft:",NFT,"gateToken:",GATE_TOKEN+")");
  const h=send(null,ctor);const r=rcpt(h);
  console.log("  deploy: block",r?.blockNumber,"status",r?.status,"tx",h);
  GATE=addr;
  fs.writeFileSync(STATE,JSON.stringify({gate:GATE,nft:NFT,token:GATE_TOKEN,deployTx:h},null,2));
  // setCommitHash(deployTxHash) — the "HashId after deployment" from gk/config
  const h2=send(GATE,iface.encodeFunctionData("setCommitHash",[h]));
  const r2=rcpt(h2);
  console.log("  setCommitHash:",r2?.status==="0x1"?"OK":"FAIL","-> commitHash =",await call("commitHash",[]));
}
console.log("\n  gate state: nft =",await call("nft",[]),"| gateToken =",await call("gateToken",[]));
console.log("  canMerge(ExchangeAccount EOA) =",await call("canMerge",[LEDGER]));
console.log("  canMerge(random)             =",await call("canMerge",["0x000000000000000000000000000000000000dEaD"]));
// fire the gate: the merge commit
const h3=send(GATE,iface.encodeFunctionData("mergeGate",[ethers.utils.id("dev->main:merge")]));
const r3=rcpt(h3);
console.log("  mergeGate(): status",r3?.status,"| logs",(r3?.logs||[]).length);
for(const l of (r3?.logs||[])){const d=iface.parseLog({topics:l.topics.map(t=>"0x"+Buffer.from(t,"base64").toString("hex")),data:"0x"+Buffer.from(l.data,"base64").toString("hex")});
  console.log("      event:",d.name,JSON.stringify(d.args.map(String)));}
console.log("  lastMerger =",await call("lastMerger",[]));
