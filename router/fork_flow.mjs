#!/usr/bin/env node
/* fork_flow.mjs — the SAME flow, executed locally with OUR key (the java-tron "localwitness" way):
 * JRErc20 (JR) + RouterMirror (the CrossFundsPool twin: 0x1129361d verb, 0x43733f0c setter),
 * mint → approve → route to both destinations, and verify the balances + events. */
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
const rcpt=(h)=>{for(let i=0;i<30;i++){const r=rpc({jsonrpc:"2.0",id:1,method:"eth_getTransactionReceipt",params:[h]}).result;if(r)return r;execFileSync("sleep",["2"]);}return null;};
const createAddr=(n)=>ethers.utils.getContractAddress({from:LEDGER,nonce:ethers.BigNumber.from(n.toString())}).toLowerCase();
const iJR=new ethers.utils.Interface(JSON.parse(fs.readFileSync("/tmp/jrout/JRErc20.abi","utf8")));
const iRM=new ethers.utils.Interface(JSON.parse(fs.readFileSync("/tmp/mirror/RouterMirror.abi","utf8")));
const iRM2=new ethers.utils.Interface(JSON.parse(fs.readFileSync("/tmp/mirror/RouterMirror.abi","utf8")));
(async()=>{
  let n=(L=nonce());
  const jrAddr=createAddr(n); send(null,"0x"+fs.readFileSync("/tmp/jrout/JRErc20.bin","utf8").trim()); n+=1n;
  const rmAddr=createAddr(n); send(null,"0x"+fs.readFileSync("/tmp/mirror/RouterMirror.bin","utf8").trim()); n+=1n;
  await new Promise(r=>setTimeout(r,3500));
  console.log(`  JRErc20 @ ${jrAddr} (${(codeAt(jrAddr).length-2)/2} B) · RouterMirror @ ${rmAddr} (${(codeAt(rmAddr).length-2)/2} B)`);
  const doTx=async(label,to,data)=>{const h=send(to,data);const r=rcpt(h);
    console.log(`  ${label}: block ${r?.blockNumber} status ${r?.status} logs ${(r?.logs||[]).length}`);
    for(const l of (r?.logs||[])){
      for(const ifc of [iJR,iRM]){ try{const d=ifc.parseLog({topics:l.topics.map(t=>"0x"+Buffer.from(t,"base64").toString("hex")),data:"0x"+Buffer.from(l.data,"base64").toString("hex")});
        console.log(`      ${d.name}(${d.args.map(String).join(", ").slice(0,90)})`);break;}catch(e){} } }
    return r;};
  await doTx("mint 50,000 JR to the EOA", jrAddr, iJR.encodeFunctionData("mint",[LEDGER, 50000000000]));
  await doTx("approve(RouterMirror, MaxUint256)", jrAddr, iJR.encodeFunctionData("approve",[rmAddr, ethers.constants.MaxUint256]));
  // the identical POJO: flags(128,192,256) · dest · 1 · token · 1 · source · 1 · amount
  for (const [dest,amt] of [[TYX5,30900000000n],[TWSB,19100000000n]]) {
    await doTx(`route → ${dest}`, rmAddr, iRM2.encodeFunctionData("route",[128,192,256,dest,1,jrAddr,1,LEDGER,1,amt]));
  }
  const call=async(to,ifc,fn,args)=>{const r=rpc({jsonrpc:"2.0",id:1,method:"eth_call",params:[{to,data:ifc.encodeFunctionData(fn,args)},"latest"]});
    if(!r.result||r.result==="0x")return "EMPTY";try{return ifc.decodeFunctionResult(fn,r.result).toString();}catch(e){return r.result;}};
  console.log("  VERIFY JR balances:", "TYX5 =", await call(jrAddr,iJR,"balances",[TYX5]), "| TWSB =", await call(jrAddr,iJR,"balances",[TWSB]));
  console.log("  VERIFY router owner:", await call(rmAddr,iRM2,"owner",[]), "| canRoute(EOA):", await call(rmAddr,iRM2,"canRoute",[LEDGER]));
  fs.writeFileSync("/root/finish/fork_flow.json", JSON.stringify({jr:jrAddr,router:rmAddr,tyx5:await call(jrAddr,iJR,"balances",[TYX5]),twsb:await call(jrAddr,iJR,"balances",[TWSB])},null,2));
})();
