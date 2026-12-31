// Sincronização do app Finanças. Sem dependências.
// 8370: sincronização com o celular (HTTP com o conteúdo cifrado em AES-256-GCM pela chave do código).
// 8372: página com o código de conexão. Só o Umbrel acessa, atrás do login dele. Nunca publique esta porta.
const fs=require('fs'),path=require('path'),http=require('http'),crypto=require('crypto')
const data=path.resolve(process.env.DADOS||path.join(__dirname,'../data'))
const syncPort=Number(process.env.PORTA_SYNC||8370),panelPort=Number(process.env.PORTA_PAINEL||8372)
const maxBody=20*1024*1024,keepCopies=30
const file=path.join(data,'estado.json'),copies=path.join(data,'copias')
fs.mkdirSync(copies,{recursive:true})

// 20 caracteres de um alfabeto de 32 = 100 bits. Sem I, L, O e U para não confundir ao digitar.
const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const newCode=()=>Array.from(crypto.randomBytes(20),b=>alphabet[b&31]).join('')
let state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null
if(!state){state={base:crypto.randomUUID(),code:process.env.CODIGO_TESTE||newCode(),seq:0,last:0,recs:{}};save(state)}
let key=keyOf(state.code)

function keyOf(code){return crypto.createHash('sha256').update('financas-sync-v1:'+code).digest()}
function save(s){
 const tmp=file+'.tmp',fd=fs.openSync(tmp,'w',0o600)
 try{fs.writeFileSync(fd,JSON.stringify(s));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
 fs.renameSync(tmp,file)
}
// Uma cópia por dia, feita antes da primeira alteração do dia.
function dailyCopy(){
 const target=path.join(copies,new Date().toISOString().slice(0,10)+'.json')
 if(!fs.existsSync(file)||fs.existsSync(target))return
 fs.copyFileSync(file,target)
 for(const f of fs.readdirSync(copies).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(0,-keepCopies))fs.rmSync(path.join(copies,f))
}
const fail=(code,message)=>{throw Object.assign(Error(message),{code,known:true})}

function open(buf){
 if(buf.length<28)fail(400,'Pedido inválido.')
 const iv=buf.subarray(0,12),d=crypto.createDecipheriv('aes-256-gcm',key,iv)
 d.setAAD(Buffer.from('pedido'));d.setAuthTag(buf.subarray(-16))
 try{return {iv,body:JSON.parse(Buffer.concat([d.update(buf.subarray(12,-16)),d.final()]).toString())}}catch{fail(403,'Código de conexão incorreto.')}
}
// A resposta fica presa ao pedido (iv nos dados autenticados): uma resposta antiga não serve para outro pedido.
function seal(o,requestIv){
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv)
 c.setAAD(Buffer.concat([Buffer.from('resposta'),requestIv]))
 return Buffer.concat([iv,c.update(JSON.stringify(o)),c.final(),c.getAuthTag()])
}
const valid=r=>r&&typeof r.id==='string'&&/^[\w-]{1,100}$/.test(r.id)&&r.id!=='__proto__'&&Number.isSafeInteger(r.t)&&r.t>=0&&typeof r.del==='boolean'&&typeof r.body==='string'&&r.body.length<=20000

function sync(b){
 const list=b.mudancas
 if(!Array.isArray(list)||!list.every(valid)||!Number.isSafeInteger(b.desde))fail(400,'Dados inválidos.')
 const changed=list.filter(r=>!(Object.hasOwn(state.recs,r.id)&&state.recs[r.id].t>=r.t))
 if(changed.length){
  dailyCopy()
  // Só troca o estado em memória depois de gravar no disco.
  const next={...state,recs:{...state.recs},last:Date.now()}
  for(const r of changed)next.recs[r.id]={t:r.t,del:r.del,body:r.del?'':r.body,seq:++next.seq}
  save(next);state=next
 }
 // Outra base: o servidor foi reinstalado ou é novo. Devolve tudo e o celular reenvia o que tem.
 const since=b.base===state.base?b.desde:0
 return {base:state.base,seq:state.seq,mudancas:Object.entries(state.recs).filter(([,r])=>r.seq>since).map(([id,r])=>({id,t:r.t,del:r.del,body:r.body}))}
}

async function read(req){
 const parts=[];let size=0
 for await(const c of req){size+=c.length;if(size>maxBody)fail(413,'Pedido muito grande.');parts.push(c)}
 return Buffer.concat(parts)
}
async function phone(req,res){
 if(req.method!=='POST'||req.url!=='/sync')fail(404,'Finanças: use o app para sincronizar.')
 const {iv,body}=open(await read(req)),out=seal(sync(body),iv)
 res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':out.length});res.end(out)
}
async function panel(req,res){
 if(req.method==='POST'&&req.url==='/novo-codigo'){
  // Cabeçalho próprio: outro site não consegue disparar a troca pelo navegador.
  if(req.headers['x-financas']!=='1')fail(403,'Pedido recusado.')
  const next={...state,code:newCode()};save(next);state=next;key=keyOf(state.code)
  res.writeHead(204);return res.end()
 }
 if(!['GET','HEAD'].includes(req.method))fail(405,'Indisponível')
 if(req.url==='/estado'){
  res.writeHead(200,{'Content-Type':'application/json'})
  return res.end(JSON.stringify({codigo:state.code,porta:syncPort,registros:Object.values(state.recs).filter(r=>!r.del).length,ultima:state.last}))
 }
 if(req.url!=='/')fail(404,'Indisponível')
 res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end(fs.readFileSync(path.join(__dirname,'painel.html')))
}
const handler=run=>async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer')
 try{await run(req,res)}catch(e){
  if(!e.known)console.error(e.message)
  if(res.headersSent)return res.destroy()
  if(!req.complete)res.setHeader('Connection','close')
  res.writeHead(e.known?e.code:500,{'Content-Type':'text/plain;charset=utf-8'});res.end(e.known?e.message:'Falha no servidor.')
 }
}
http.createServer(handler(phone)).listen(syncPort,()=>console.log('Sincronização: porta '+syncPort))
http.createServer(handler(panel)).listen(panelPort,()=>console.log('Painel: porta '+panelPort))
for(const s of ['SIGTERM','SIGINT'])process.on(s,()=>process.exit(0))
