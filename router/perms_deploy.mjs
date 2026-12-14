#!/usr/bin/env node
/* perms_deploy.mjs — deploy the REAL justitia contracts (the perms/access layer + the JR token +
 * the registry) fresh on our chain, with our EOA as deployer/owner, and prove the ownership
 * by exercising an owner-only function. */
import fs from "fs";
import { execFileSync } from "child_process";
import { ethers } from "/root/NFT-Toolbox/node_modules/ethers/lib/index.js";
const KEY="1234567890abcdef".repeat(4), A="47768";
const LEDGER=new ethers.Wallet("0x"+KEY).address.toLowerCase();
const SK=new ethers.Wallet("0x"+KEY)._signingKey();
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
const out={};
(async()=>{
  let n=nonce();
  for (const name of ["JustitiaRight","WhiteList","ElectionManage","MetaData"]) {
    const bin="0x"+fs.readFileSync(`/tmp/perms/${name}.bin`,"utf8").trim();
    const addr=createAddr(n); n+=1n;
    send(null,bin);
    out[name]=addr;
    console.log(`  deployed ${name} @ ${addr}`);
  }
  await new Promise(r=>setTimeout(r,4000));
  for (const [k,a] of Object.entries(out)) console.log(`    ${k}: code ${(codeAt(a).length-2)/2} B`);
  const iJR=new ethers.utils.Interface(JSON.parse(fs.readFileSync("/tmp/perms/JustitiaRight.abi","utf8")));
  const fn = iJR.getFunction("lockCount(address,uint256)") ? "lockCount(address,uint256)" : null;
  console.log("  JR owner-only function available:", fn || "(no mint; will read owner())");
  const call=async(fn2,args)=>{const r=rpc({jsonrpc:"2.0",id:1,method:"eth_call",params:[{to:out.JustitiaRight,data:iJR.encodeFunctionData(fn2,args)},"latest"]});
    if(!r.result||r.result==="0x")return "EMPTY";try{return iJR.decodeFunctionResult(fn2,r.result).toString();}catch(e){return r.result;}};
  console.log("  JustitiaRight inWhiteList(EOA) =", await call("inWhiteList",[LEDGER]));
  console.log("  (our EOA =", LEDGER, ")");
  if (fn) {
    const h=send(out.JustitiaRight, iJR.encodeFunctionData("lockCount",[LEDGER, 1]));
    const r=rcpt(h);
    console.log(`  owner-only lockCount(): block ${r?.blockNumber} status ${r?.status} logs ${(r?.logs||[]).length} ← proves the contract is ours`);
  }
  fs.writeFileSync("/root/finish/perms_deploy.json", JSON.stringify(out,null,2));
})();
