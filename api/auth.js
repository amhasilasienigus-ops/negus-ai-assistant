'use strict';
const crypto = require('node:crypto');
const ALLOWED_ORIGINS = new Set(['https://amhasilasienigus-ops.github.io','https://negus-ai-assistant.vercel.app','https://negus-ai-assistant-git-feature-single-pin-session-auth-negusai.vercel.app']);
function cors(req,res){const origin=req.headers.origin||'';if(ALLOWED_ORIGINS.has(origin))res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Cache-Control','no-store');}
module.exports=async function handler(req,res){
 cors(req,res);
 if(req.method==='OPTIONS')return res.status(204).end();
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed.'});
 const expected=String(process.env.NEGUS_CHAT_PIN||process.env.NEGUS_ACCESS_PIN||'').trim();
 const secret=String(process.env.NEGUS_SESSION_SECRET||process.env.SUPABASE_SERVICE_ROLE_KEY||'');
 if(!expected||secret.length<32)return res.status(503).json({error:'Secure PIN sign-in is not configured. Set NEGUS_ACCESS_PIN and a 32+ character NEGUS_SESSION_SECRET.'});
 const body=req.body&&typeof req.body==='object'?req.body:{};
 if(body.action!=='login')return res.status(400).json({error:'Unknown sign-in action.'});
 const supplied=typeof body.pin==='string'?body.pin.trim():'';
 const a=Buffer.from(supplied,'utf8'),b=Buffer.from(expected,'utf8');
 if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return res.status(401).json({error:'NEGUS PIN ትክክል አይደለም።'});
 const now=Math.floor(Date.now()/1000),payload=Buffer.from(JSON.stringify({v:1,iat:now,exp:now+30*24*60*60})).toString('base64url');
 const sig=crypto.createHmac('sha256',secret).update(payload).digest('base64url');
 return res.status(200).json({ok:true,session_token:'v1.'+payload+'.'+sig,expires_at:now+30*24*60*60});
};