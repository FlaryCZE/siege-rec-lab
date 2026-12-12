import { getPositionAt } from './analytics.js?v=25';
// Orthographic section renderer. Shared camera coordinates are in replay metres.
const sectionMaps={
 oregon:{levels:[-3.4,.2,3.8,7.4,11],labels:['B','1F','2F','3F','Roof']},
 clubhouse:{levels:[-4.4,.4,4.3,8.2],labels:['B','1F','2F','Roof']},
 lair:{levels:[27.2,31.2,35.2,39.2],labels:['B','1F','2F','Roof']}
};
function mapLevels(slug){
 const {levels,labels}=sectionMaps[slug];
 return levels.map((z,i)=>({z,id:labels[i],short:labels[i],label:labels[i],
 min:i?(z+levels[i-1])/2:-Infinity,max:i+1<levels.length?(z+levels[i+1])/2:Infinity}));
}
function renderer(layer,canvas){
 const gl=layer.getContext('webgl2',{alpha:true,antialias:true});
 if(!gl)return null;
 const program=gl.createProgram();
 function shader(type,source){
   const obj=gl.createShader(type);
   gl.shaderSource(obj,source);gl.compileShader(obj);
   if(!gl.getShaderParameter(obj,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(obj));
   gl.attachShader(program,obj);
 }
 shader(gl.VERTEX_SHADER,`#version 300 es
 layout(location=0) in vec3 position;
 uniform vec3 center;
 uniform vec4 axes, screen;
 uniform float spacing;
 out vec3 world;
 void main(){
  world=position*.01;
  vec3 q=world-center;
  float x=q.x*axes.x-q.y*axes.y;
  float y=q.x*axes.y+q.y*axes.x;
  float z=q.z*spacing;
  gl_Position=vec4(screen.xy+screen.zw*vec2(x,y*axes.z+z*axes.w),(y*axes.w-z*axes.z)/250.,1.);
 }`);
 shader(gl.FRAGMENT_SHADER,`#version 300 es
 precision highp float;
 in vec3 world;
 uniform vec3 cut;
 out vec4 pixel;
 void main(){
  vec3 n=normalize(cross(dFdx(world),dFdy(world)));
  if(world.z<cut.x||world.z>cut.y) discard;
  float up=abs(n.z);
  float lighting=.48+.38*abs(dot(n,normalize(vec3(.32,-.64,.72))))+.14*abs(n.y);
  vec3 shade=mix(vec3(.40,.54,.67),vec3(.20,.29,.37),smoothstep(.65,.94,up));
  vec2 grid=abs(fract(world.xy*.5-.5)-.5)/max(fwidth(world.xy*.5),vec2(.0001));
  float line=1.-min(min(grid.x,grid.y),1.);
  shade*=lighting;
  shade+=vec3(.035,.05,.06)*line*up;
  shade*=mix(.65,1.08,smoothstep(cut.z-.55,cut.z+1.,world.z));
  if(world.z>cut.y-.045 && up<.7) shade=vec3(.70,.83,.94);
  pixel=vec4(shade,1.);
 }`);
 gl.linkProgram(program);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 gl.useProgram(program);
 const loc=name=>gl.getUniformLocation(program,name);
 const buffer=gl.createBuffer();
 gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
 gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.SHORT,false,0,0);
 gl.enable(gl.DEPTH_TEST);
 let count=0,last='';
 return {
  set(data){
    last='';
    gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
    count=data.length/3;
  },
  dispose(){ gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  paint(enabled,W,H,dpr,cx,cy,cz,c,s,u,v,k,spacing,dx,dy,min,max,z){
    layer.hidden=!enabled||!count;
    if(layer.hidden){last='';return false}
    const frame=[W,H,dpr,cx,cy,cz,c,s,u,v,k,spacing,dx,dy,min,max,z].join();
    if(last===frame)return true;
    last=frame;
    if(layer.width!==canvas.width||layer.height!==canvas.height){layer.width=canvas.width;layer.height=canvas.height}
    gl.viewport(0,0,layer.width,layer.height);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniform3f(loc('center'),cx,cy,cz);
    gl.uniform4f(loc('axes'),c,s,u,v);
    gl.uniform4f(loc('screen'),2*dx/W,-2*dy/H,2*k/W,2*k/H);
    gl.uniform1f(loc('spacing'),spacing);
    gl.uniform3f(loc('cut'),min,max,z);
    gl.drawArrays(gl.TRIANGLES,0,count);
    return true;
  }
 };
}

export const supportsMap = slug => Object.hasOwn(sectionMaps,slug);

// The offline lab is read as inert text. Ignore its example rounds, scripts and decoder.
export function readModels(text) {
  const start = text.indexOf('"models":{"oregon":"');
  const end = text.indexOf(',"examples":',start);
  const fields = start >= 0 && end > start ? text.slice(start+9,end) : text;
  let models;
  try { models = JSON.parse(fields); } catch { throw Error('Choose Siege-Map-Lab.html or a map pack.'); }
  const pack = {};
  for (const slug of Object.keys(sectionMaps)) {
    const data = models?.[slug];
    if (typeof data !== 'string' || data.length > 8000000 || !/^H4sI[A-Za-z0-9+/]+=*$/.test(data))
      throw Error('Missing or invalid map data for '+slug);
    pack[slug] = data;
  }
  return pack;
}

export async function decodeMap(encoded) {
  const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > 12000000) throw Error('Map too large');
    chunks.push(chunk);
  }
  if (!size || size%18) throw Error('Invalid map geometry');
  return new Int16Array(await new Blob(chunks).arrayBuffer());
}

function localMaps(slug,pack) {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open('siege-local-geometry',1);
    req.onupgradeneeded = () => req.result.createObjectStore('maps');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('maps',pack === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('maps');
      if (pack === null) store.clear();
      else if (pack) for (const [key,value] of Object.entries(pack)) store.put(value,key);
      const get = store.get(slug);
      tx.oncomplete = () => resolve(get.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

export function openSpatial(spec,round,replay,deaths,name,refresh) {
  const dialog = document.createElement('dialog');
  dialog.id = 'spatial-view';
  dialog.setAttribute('aria-label','3D replay');
  const levels = mapLevels(spec.slug);
  dialog.style.cssText = 'background:#10151d;color:#eef3fa;border:1px solid #374353;border-radius:14px;width:94vw;height:90dvh;padding:14px;margin:auto;display:flex;flex-direction:column;gap:12px;font:13px system-ui';
  const bar = 'display:flex;gap:10px;align-items:center;flex-wrap:wrap';
  dialog.innerHTML = `<div style="${bar}">
    <strong style="margin-right:auto">${spec.name} &nbsp; / &nbsp; R${Number(round.roundNum)} &nbsp; · &nbsp; 3D</strong>
    <input type="file" accept=".html,.json" hidden>
    <button class="btn btn-sm" data-import>Load local maps</button>
    <button class="btn btn-sm" data-forget hidden>Forget maps</button>
    <button class="btn btn-sm" data-close>Back to 2D</button>
    </div>
    <div style="position:relative;flex:1;min-height:120px;overflow:hidden;background:radial-gradient(#172839,#090e15);border-radius:9px">
      <canvas style="position:absolute;width:100%;height:100%;inset:0"></canvas>
      <canvas style="position:absolute;width:100%;height:100%;inset:0;touch-action:none;cursor:grab"></canvas>
      <div role="status" style="position:absolute;top:12px;left:12px;background:#0b111cdb;padding:8px 12px;border-radius:6px;pointer-events:none">Checking local maps…</div>
    </div>
    <div style="${bar}">
      <button class="btn btn-primary btn-sm" data-play>Play</button>
      <output></output><input type="range" min="0" step=".05" style="flex:1;min-width:100px" aria-label="Round time">
      <select aria-label="Floor">${levels.map(l=>`<option>${l.id}</option>`).join('')}</select>
      <button class="btn btn-sm" data-reset>Reset camera</button>
    </div><div style="color:#9baec3">Drag to orbit · Shift-drag to pan · Scroll to zoom · Select a floor to cut away upper levels</div>`;
  document.body.append(dialog);
  dialog.showModal();
  const $ = sel => dialog.querySelector(sel);
  const [layer,canvas] = dialog.querySelectorAll('canvas');
  const ctx = canvas.getContext('2d'), status = $('[role=status]'), floor = $('select');
  const scrub = $('input[type=range]'), play = $('[data-play]'), file = $('input[type=file]');
  scrub.max = round.duration;
  const median = arr => arr.sort((a,b)=>a-b)[Math.floor(arr.length/2)] ?? 0;
  const pts = round.positions.filter((_,i)=>i%8===0);
  const cx = median(pts.map(p=>p.x)), cy = median(pts.map(p=>p.y));
  const z = median(pts.map(p=>p.z));
  floor.selectedIndex = Math.max(0,levels.findIndex(l=>z>=l.min && z<l.max));
  let gpu, ready=false, angle=-.42, tilt=1, zoom=1, dx=0, dy=0, dragging;
  let frame=0, last=0, closed=false;
  function paint() {
    if (closed) return;
    const W=canvas.clientWidth,H=canvas.clientHeight,dpr=Math.min(devicePixelRatio,2);
    if (!W || !H) return;
    if (canvas.width!==Math.round(W*dpr) || canvas.height!==Math.round(H*dpr)) {
      canvas.width=Math.round(W*dpr); canvas.height=Math.round(H*dpr);
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,W,H);
    const l=levels[floor.selectedIndex],k=Math.min(W/60,H/45)*zoom;
    const c=Math.cos(angle),s=Math.sin(angle),u=Math.sin(tilt),v=Math.cos(tilt);
    if (ready) gpu.paint(true,W,H,dpr,cx,cy,l.z,c,s,u,v,k,1,dx,dy,l.z-.65,l.z+1.55,l.z);
    const project=(x,y,h)=>[W/2+dx+((x-cx)*c-(y-cy)*s)*k,H/2+dy-(((x-cx)*s+(y-cy)*c)*u+(h-l.z)*v)*k];
    function line(a,b,color,width) {
      ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();
    }
    if (!ready) for(let i=-40;i<=40;i+=2) {
      line(project(cx+i,cy-40,l.z),project(cx+i,cy+40,l.z),'#304153',1);
      line(project(cx-40,cy+i,l.z),project(cx+40,cy+i,l.z),'#304153',1);
    }
    for (const p of round.players) {
      const death=deaths.get(p.player) ?? Infinity;
      const pos=getPositionAt(round,p.player,Math.min(death,replay.t));
      if (!pos || pos.z<l.min || pos.z>=l.max) continue;
      const [x,y]=project(pos.x,pos.y,pos.z);
      const color=p.side==='attack'?'#ffab60':'#55cfff';
      if (death<=replay.t) {
        line([x-4,y-4],[x+4,y+4],color,2);line([x+4,y-4],[x-4,y+4],color,2);continue;
      }
      const a=pos.yaw*Math.PI/180;
      if (Number.isFinite(pos.yaw)) line([x,y],project(pos.x+2*Math.cos(a),pos.y+2*Math.sin(a),pos.z),color,3);
      ctx.beginPath();ctx.arc(x,y,6,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#07111e';ctx.lineWidth=2;ctx.stroke();
      ctx.font='600 12px system-ui';ctx.textAlign='center';ctx.lineWidth=4;
      ctx.strokeText(name(p.player),x,y-12);ctx.fillStyle='white';ctx.fillText(name(p.player),x,y-12);
    }
    scrub.value=replay.t;
    $('output').textContent=replay.t.toFixed(1)+' / '+Math.round(round.duration)+' s';
  }

  async function load(source) {
    const button=$('[data-import]'), forget=$('[data-forget]');
    button.disabled=forget.disabled=true;
    status.hidden=false;
    status.textContent='Loading local maps…';
    try {
      if (source?.size>64000000) throw Error('Map pack too large');
      const pack=source ? readModels(await source.text()) : undefined;
      const encoded=pack?.[spec.slug] || await localMaps(spec.slug);
      if (!encoded) {
        status.textContent='Load Siege-Map-Lab.html to add buildings. Only map geometry is saved in this browser.';
        return;
      }
      if (!pack) forget.hidden=false;
      const data=await decodeMap(encoded);
      if (closed) return;
      gpu ||= renderer(layer,canvas);
      if (!gpu) throw Error('WebGL 2 unavailable. Showing player tracks only.');
      gpu.set(data);
      ready=true;
      paint();
      if (pack) await localMaps(spec.slug,pack);
      forget.hidden=false;
      status.hidden=true;
    } catch (e) { status.textContent=e.message; }
    finally { button.disabled=forget.disabled=false; }
  }
  $('[data-import]').onclick=()=>file.click();
  file.onchange=()=>{ if (file.files[0]) load(file.files[0]); file.value=''; };
  $('[data-forget]').onclick=async()=>{
    try {
      await localMaps(spec.slug,null);
      ready=false;layer.hidden=true;$('[data-forget]').hidden=true;
      status.hidden=false;status.textContent='Local maps removed.';paint();
    } catch (e) { status.hidden=false;status.textContent=e.message; }
  };
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId);
    dragging={x:e.clientX,y:e.clientY,angle,tilt,dx,dy,pan:e.shiftKey};
  };
  canvas.onlostpointercapture=()=>dragging=null;
  canvas.onpointermove=e=>{
    if (!dragging) return;
    const x=e.clientX-dragging.x,y=e.clientY-dragging.y;
    if (dragging.pan) { dx=dragging.dx+x;dy=dragging.dy+y; }
    else { angle=dragging.angle+x*.008;tilt=Math.min(Math.PI/2,Math.max(.18,dragging.tilt+y*.008)); }
    paint();
  };
  canvas.onwheel=e=>{e.preventDefault();zoom=Math.max(.25,Math.min(8,zoom*Math.exp(-e.deltaY*.001)));paint();};
  $('[data-reset]').onclick=()=>{angle=-.42;tilt=zoom=1;dx=dy=0;paint();};
  floor.onchange=paint;
  scrub.oninput=()=>{replay.t=Number(scrub.value);paint();};
  function pause() { cancelAnimationFrame(frame);frame=last=0;play.textContent='Play'; }
  function tick(now) {
    if (last) replay.t=Math.min(round.duration,replay.t+Math.min(.1,(now-last)/1000)*(replay.speed||1));
    last=now;paint();
    if (replay.t>=round.duration) pause();
    else frame=requestAnimationFrame(tick);
  }
  play.onclick=()=>{
    if (frame) return pause();
    if (replay.t>=round.duration) replay.t=0;
    play.textContent='Pause';frame=requestAnimationFrame(tick);
  };
  const observer=new ResizeObserver(paint);
  observer.observe(canvas);
  function close() {
    if (closed) return;
    closed=true;pause();observer.disconnect();gpu?.dispose();dialog.close();dialog.remove();refresh();
  }
  dialog.oncancel=dialog.onclose=$('[data-close]').onclick=close;
  paint();load();
  return close;
}
