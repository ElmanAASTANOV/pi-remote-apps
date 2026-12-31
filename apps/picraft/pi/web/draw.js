'use strict'
const canvas = document.querySelector('canvas'), gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true })
const NOISE = `float h1(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}`
const SKY = `uniform vec3 zen,hor,sunCol,toSun;uniform float night,time;${NOISE}
vec3 sky(vec3 d){float y=max(d.y,0.);vec3 c=mix(hor,zen,pow(smoothstep(0.,.75,y),.55));float s=max(dot(d,toSun),0.);c+=sunCol*(pow(s,6.)*.05+pow(s,60.)*.12)*(1.-night*.6);return c;}
vec3 lights(vec3 d){vec3 c=vec3(0);vec3 r=normalize(cross(vec3(0,1,0),toSun)),u=cross(toSun,r);float f=dot(d,toSun);if(f>0.){vec2 p=vec2(dot(d,r),dot(d,u))/f;float w=night>.5?.05:.062;if(max(abs(p.x),abs(p.y))<w){vec2 q=floor((p/w+1.)*5.);if(night>.5){c+=(distance(q,vec2(6.5,5.5))<3.4?vec3(.02,.03,.06):vec3(1.5,1.6,1.7)*(.8+.2*h1(q)));}else c+=sunCol*4.;}}
if(night>.5&&d.y>.02){vec3 a=abs(d);vec2 p=a.y>a.x&&a.y>a.z?d.xz/a.y:a.x>a.z?d.yz/a.x+7.:d.xy/a.z+13.;vec2 g=floor(p*110.);float v=h1(g);if(v>.9955)c+=vec3(.9,.95,1.1)*(.35+.65*h1(g+5.))*(.75+.25*sin(time*2.+v*9000.))*smoothstep(.02,.3,d.y);}return c;}`
const VERT = `#version 300 es
precision highp float;precision highp int;layout(location=0)in vec3 p;layout(location=1)in vec3 uvt;layout(location=2)in vec3 n;layout(location=3)in vec4 l;layout(location=4)in vec3 c;uniform mat4 cam,sunM;uniform vec3 shift;uniform float flat_;out vec3 P,N,T_,C;out vec4 L_,S;
void main(){P=p+shift;N=n;T_=uvt;C=c;L_=l;S=sunM*vec4(P+n*.09,1);gl_Position=cam*vec4(P,1);}`
const LAND = VERT.slice(0, VERT.indexOf('layout')) + `layout(location=0)in vec4 a;layout(location=1)in vec4 b;layout(location=2)in vec4 c;uniform mat4 cam,sunM;uniform vec3 shift;out vec3 P,N,T_,C;out vec4 L_,S;
const vec3 side[6]=vec3[](vec3(1,0,0),vec3(-1,0,0),vec3(0,1,0),vec3(0,-1,0),vec3(0,0,1),vec3(0,0,-1));
void main(){P=a.xyz/256.+shift;N=side[int(b.z+.5)];T_=vec3(b.xy/16.,a.w);C=vec3(1);L_=vec4(b.w/255.,c.x/255.,c.y/255.,c.z/100.);S=sunM*vec4(P+N*.09,1);gl_Position=cam*vec4(P,1);}`
const FRAG = `#version 300 es
precision highp float;precision highp int;precision highp sampler2DArray;precision highp sampler2DShadow;in vec3 P,N,T_,C;in vec4 L_,S;uniform sampler2DArray tiles;uniform sampler2DShadow shade;uniform vec3 eye,amb;uniform float mode,fog,under,alpha,gain;out vec4 o;${SKY}
float shadow(){vec3 s=S.xyz*.5+.5;if(max(abs(s.x-.5),abs(s.y-.5))>.498||s.z>1.)return 1.;float a=0.;for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)a+=texture(shade,vec3(s.xy+vec2(i,j)/2048.,s.z-.0007));a/=9.;float e=max(abs(s.x-.5),abs(s.y-.5));return mix(a,1.,smoothstep(.42,.498,e));}
float caustic(vec2 p){vec2 q=floor(p*8.)/8.;float a=sin(q.x*1.7+time*1.1+sin(q.y*1.3+time*.6)*1.6),b=sin(q.y*1.9-time*.9+sin(q.x*1.1-time*.7)*1.7);return pow(1.-abs(a+b)*.5,5.);}
void main(){vec4 L=max(L_,vec4(0));vec3 T=T_;if(L.w>1.02&&L.w<1.08)T.y-=floor(time*3.)/16.;vec3 d=P-eye;float far=length(d);d/=far;float sh=shadow();vec3 n=normalize(N);
if(mode>.5&&mode<1.5){float deep=L.x*15.;vec2 q=floor(P.xz*8.)/8.;float t=time;vec2 w=vec2(sin(q.x*.9+t*1.3+sin(q.y*.5+t*.4)*2.)+.5*sin(q.y*2.3-t*1.9),cos(q.y*.8+t*1.1+sin(q.x*.6-t*.5)*2.)+.5*sin(q.x*2.1+t*1.7));float calm=1./(1.+far*.018);n=normalize(vec3(w.x*.055*calm,1.,w.y*.055*calm));
float fr=.03+.97*pow(1.-max(dot(-d,n),0.),5.);vec3 r=reflect(d,n);r.y=abs(r.y);vec3 sun=sunCol*(.25+.75*sh);vec3 body=mix(vec3(.10,.42,.40),vec3(.006,.085,.105),smoothstep(.4,7.,deep));body*=(amb*1.3+sunCol*max(toSun.y,0.)*.42*(.4+.6*sh));float streak=h1(q*3.+floor(t*1.5));body+=step(.985,streak)*(amb+sunCol*.2)*.12*calm;
vec3 c=mix(body,sky(r),fr*.82);float g=max(dot(r,toSun),0.);c+=sun*(pow(g,260.)*2.6+pow(g,30.)*.10);c+=vec3(1.,.55,.2)*L.z*L.z*.5;float foam=step(deep,1.05+.4*sin(q.x*1.1+q.y*.7+t*.9))*step(.36,h1(q*8.+floor(t*1.2)*.0));c=mix(c,(amb*1.5+sunCol*.55*sh)*.8,foam*.62*smoothstep(.05,.3,deep));float a=mix(.66,.95,smoothstep(.3,4.5,deep));a=max(a,fr);c=mix(c,sky(vec3(d.x,max(d.y,0.),d.z)),1.-exp(-pow(far*fog,2.)));o=vec4(c,max(a,foam*.8));return;}
vec4 t=texture(tiles,T);if(t.a<.5)discard;vec3 a=pow(t.rgb,vec3(2.2))*C;float s=L.y*L.y,nl=max(dot(n,toSun),0.);if(mode>2.5)nl=nl*.5+.4;float bounce=max(0.,.35-n.y*.35)*.35;
vec3 li=sunCol*nl*sh*smoothstep(.25,.8,L.y)+(amb*(.72+.28*n.y)+sunCol*bounce*amb*.8)*s*L.x+vec3(1.,.6,.32)*pow(L.z,2.4)*(night>.5?1.15:.8)*L.x*gain+vec3(.012,.014,.02);
if(under>0.&&P.y<31.8){float w=caustic(P.xz+P.y*.4);li=li*.75+vec3(.35,.95,.85)*w*max(n.y*.7+.3,0.)*.75*L.y;}
vec3 c=a*li;float br=max(t.r,max(t.g,t.b));c+=a*L.w*1.05*(L.w>1.1?1.:smoothstep(.42,.85,br));
if(under>0.){vec3 k=exp(-far*vec3(.115,.034,.028));vec3 w=mix(vec3(.004,.05,.07),vec3(.05,.34,.36),smoothstep(-.35,.75,d.y))*under;c=c*k+w*(1.-exp(-far*.045));}
else{float f=1.-exp(-pow(far*fog*(mode>1.5&&mode<2.5?.38:1.),2.));c=mix(c,sky(vec3(d.x,max(d.y,0.),d.z)),f);}
o=vec4(c,alpha);}`
const SHADOW_V = `#version 300 es
precision highp float;layout(location=0)in vec3 p;layout(location=1)in vec3 uvt;uniform mat4 cam;out vec3 T;void main(){T=uvt;gl_Position=cam*vec4(p,1);}`
const SHADOW_L = `#version 300 es
precision highp float;layout(location=0)in vec4 a;layout(location=1)in vec4 b;uniform mat4 cam;uniform vec3 shift;out vec3 T;void main(){T=vec3(b.xy/16.,a.w);gl_Position=cam*vec4(a.xyz/256.+shift,1);}`
const SHADOW_F = `#version 300 es
precision highp float;precision highp sampler2DArray;in vec3 T;uniform sampler2DArray tiles;void main(){if(texture(tiles,T).a<.5)discard;}`
const FULL = `#version 300 es
precision highp float;out vec2 q;void main(){q=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(q*2.-1.,.99999,1);}`
const SKY_F = `#version 300 es
precision highp float;precision highp int;in vec2 q;uniform mat4 back;uniform float under;out vec4 o;${SKY}
void main(){vec4 a=back*vec4(q*2.-1.,1,1);vec3 d=normalize(a.xyz/a.w);vec3 c=under>0.?mix(vec3(.004,.05,.07),vec3(.05,.34,.36),smoothstep(-.35,.75,d.y))*under:sky(d)+lights(d);o=vec4(c,1);}`
const BLUR_F = `#version 300 es
precision highp float;in vec2 q;uniform sampler2D pic;uniform vec2 dir;uniform float first;out vec4 o;void main(){vec3 c=vec3(0);float w[5]=float[](.227,.194,.121,.054,.016);for(int i=-4;i<=4;i++){vec3 s=min(texture(pic,q+dir*float(i)).rgb,vec3(12));if(first>.5)s*=smoothstep(1.5,3.6,max(s.r,max(s.g,s.b)));c+=s*w[abs(i)];}o=vec4(c,1);}`
const LAST_F = `#version 300 es
precision highp float;in vec2 q;uniform sampler2D pic,shine;uniform float bright;out vec4 o;void main(){vec3 c=texture(pic,q).rgb+texture(shine,q).rgb*.26;c*=bright;c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);float g=dot(c,vec3(.3,.59,.11));c=max(mix(vec3(g),c,.88),0.);vec2 v=q-.5;c*=1.-dot(v,v)*.42;o=vec4(pow(c,vec3(1./2.2)),1);}`
function program(v, f) { const p = gl.createProgram(); for (const [k, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x) } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)); const at = {}; return { p, at: n => n in at ? at[n] : at[n] = gl.getUniformLocation(p, n) } }
const pMain = program(VERT, FRAG), pLand = program(LAND, FRAG), pShadowLand = program(SHADOW_L, SHADOW_F), pShadow = program(SHADOW_V, SHADOW_F), pSky = program(FULL, SKY_F), pBlur = program(FULL, BLUR_F), pLast = program(FULL, LAST_F)
// The tiles
const LOUD = new Set(['star', 'rugRed', 'rugBlue', 'pomLeaf', 'poplarLeaf', 'juniperLeaf', 'saffron', 'poppy', 'copper', 'iron', 'chest', 'turquoise', 'coralPink', 'coralGold', 'clay', 'turfSide'].map(n => TILE[n]))
const tilesTex = gl.createTexture(), pixels = new Uint8Array(painters.length * 1024)
painters.forEach((f, t) => { let r = 0, g = 0, b = 0, n = 0; for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { let c = f(x, y); if (c[3]) { const m = c[0] * .3 + c[1] * .59 + c[2] * .11, q = LOUD.has(t) ? .42 : .24; c = [...c.slice(0, 3).map(v => mix(v, m, q) * .94), 255] } pixels.set(c, t * 1024 + (y * 16 + x) * 4); if (c[3]) { r += c[0]; g += c[1]; b += c[2]; n++ } } for (let i = 0; i < 256; i++) { const k = t * 1024 + i * 4; if (!pixels[k + 3]) { pixels[k] = r / n; pixels[k + 1] = g / n; pixels[k + 2] = b / n } } })
gl.bindTexture(gl.TEXTURE_2D_ARRAY, tilesTex); gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA, 16, 16, painters.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels); gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, 2)
// Meshes
const MOST = 1 << 18, ids = new Uint32Array(MOST * 6); for (let i = 0; i < MOST; i++) ids.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6)
const idBuf = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idBuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ids, gl.STATIC_DRAW)
function upload(mesh, still) { if (!mesh.vao) { mesh.vao = gl.createVertexArray(); mesh.buf = gl.createBuffer(); gl.bindVertexArray(mesh.vao); gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf); [[3, 0], [3, 12], [3, 24], [4, 36], [3, 52]].forEach(([n, o], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 64, o) }); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idBuf); gl.bindVertexArray(null) } gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf); gl.bufferData(gl.ARRAY_BUFFER, mesh.a.subarray(0, mesh.n), still ? gl.STATIC_DRAW : gl.STREAM_DRAW) }
const paint = m => { if (!m.n) return; gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.quads * 6, gl.UNSIGNED_INT, 0) }
const clouds = new Mesh(1 << 18), CLOUDS = 72
for (let i = 0; i < CLOUDS; i++) for (let j = 0; j < CLOUDS; j++) { const on = (a, b) => { a = (a + CLOUDS) % CLOUDS; b = (b + CLOUDS) % CLOUDS; return noise(a / 6, b / 4, 110, 12) * .7 + hash(a, b, 111) * .3 > .6 }; if (!on(i, j)) continue; for (let f = 0; f < 6; f++) { const [n, u, v, o] = FACES[f]; if (n[1] === 0 && on(i + n[0], j + n[2])) continue; clouds.room(64); for (const [a, b] of CORNERS) clouds.v((i + o[0] + u[0] * a + v[0] * b) * 9, 112 + (o[1] + v[1] * b) * 3, (j + o[2] + u[2] * a + v[2] * b) * 9, 0, 0, 0, ...n, 1, 1, 0, 0, .8, .8, .8) } }
upload(clouds, true); clouds.a = null
function uploadLand(l, m) { if (!l.vao) { l.vao = gl.createVertexArray(); l.buf = gl.createBuffer(); gl.bindVertexArray(l.vao); gl.bindBuffer(gl.ARRAY_BUFFER, l.buf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.SHORT, false, 16, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, false, 16, 8); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, false, 16, 12); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idBuf); gl.bindVertexArray(null) } gl.bindBuffer(gl.ARRAY_BUFFER, l.buf); gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW); l.land = m.land; l.water = m.water }
function dropMesh(l) { if (l.vao) { gl.deleteVertexArray(l.vao); gl.deleteBuffer(l.buf); l.vao = null } }
/** Leaves out what lies outside of the picture. */
function seen(m, l) { const x = l.x * 16 + 8, z = l.z * 16 + 8, y = l.tall / 2, r = [[1, 1], [1, -1], [0, 1], [0, -1]]; for (const [i, s] of r) { const a = m[3] + s * m[1 - i], b = m[7] + s * m[5 - i], c = m[11] + s * m[9 - i], d = m[15] + s * m[13 - i]; if (a * x + b * y + c * z + d < -(Math.abs(a) * 8 + Math.abs(b) * y + Math.abs(c) * 8)) return false } return true }
function paintLand(p, list, water) { for (const l of list) { const k = water ? l.water : l.land; if (!k) continue; gl.uniform3f(p.at('shift'), l.x * 16, 0, l.z * 16); gl.bindVertexArray(l.vao); gl.drawElements(gl.TRIANGLES, k * 6, gl.UNSIGNED_INT, water ? l.land * 24 : 0) } }
// Targets
const shadowTex = gl.createTexture(), shadowBuf = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 2048, 2048); for (const [k, v] of [[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuf); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0); gl.drawBuffers([gl.NONE])
const HDR = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float') ? gl.RGBA16F : gl.RGBA8
let big
function targets(w, h) { if (big && big.w === w && big.h === h) return; if (big) { gl.deleteRenderbuffer(big.c); gl.deleteRenderbuffer(big.d); gl.deleteFramebuffer(big.f); for (const t of big.t) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f) } }
  const f = gl.createFramebuffer(), c = gl.createRenderbuffer(), d = gl.createRenderbuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); for (const [r, k, a] of [[c, HDR, gl.COLOR_ATTACHMENT0], [d, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) { gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, k, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, gl.RENDERBUFFER, r) }
  const flat = (w, h) => { const t = gl.createTexture(), f = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, HDR, w, h); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f, w, h } }
  big = { w, h, f, c, d, t: [flat(w, h), flat(w >> 2, h >> 2), flat(w >> 2, h >> 2)] } }
// Matrices
const mul = (a, b) => { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) o[i * 4 + j] = a[j] * b[i * 4] + a[4 + j] * b[i * 4 + 1] + a[8 + j] * b[i * 4 + 2] + a[12 + j] * b[i * 4 + 3]; return o }
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const l = Math.hypot(...a); return a.map(v => v / l) }
const look = (e, t) => { const z = unit(sub(e, t)), x = unit(cross([0, 1, 0], z)), y = cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]) }
const lens = (fov, r, n, f) => { const s = 1 / Math.tan(fov / 2); return new Float32Array([s / r, 0, 0, 0, 0, s, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]) }
const ortho = (r, n, f) => new Float32Array([1 / r, 0, 0, 0, 0, 1 / r, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1])
const inverse = m => { const o = new Float32Array(16), a = [...m]; const s = []; for (let i = 0; i < 4; i++) s.push([a[i], a[4 + i], a[8 + i], a[12 + i], +(i === 0), +(i === 1), +(i === 2), +(i === 3)]); for (let c = 0; c < 4; c++) { let p = c; for (let r = c; r < 4; r++) if (Math.abs(s[r][c]) > Math.abs(s[p][c])) p = r; [s[c], s[p]] = [s[p], s[c]]; const k = s[c][c]; for (let j = 0; j < 8; j++) s[c][j] /= k; for (let r = 0; r < 4; r++) if (r !== c) { const q = s[r][c]; for (let j = 0; j < 8; j++) s[r][j] -= q * s[c][j] } } for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) o[j * 4 + i] = s[i][4 + j]; return o }
const TIMES = {
  day: { sun: [1.7, 1.5, 1.2], amb: [.3, .37, .48], zen: [.05, .16, .4], hor: [.36, .49, .58], bright: .72, fog: .0052 }, evening: { sun: [1.75, .95, .5], amb: [.25, .26, .38], zen: [.07, .1, .25], hor: [.6, .33, .2], bright: .74, fog: .006 },
  dusk: { sun: [1.7, .85, .55], amb: [.3, .29, .42], zen: [.06, .07, .22], hor: [.72, .28, .22], bright: .9, fog: .008 }, night: { sun: [.24, .33, .58], amb: [.10, .15, .30], zen: [.006, .011, .038], hor: [.035, .065, .14], bright: 1.15, fog: .008 } }
const blend = (a, b, t) => Object.fromEntries(Object.keys(a).map(k => [k, Array.isArray(a[k]) ? a[k].map((v, i) => mix(v, b[k][i], t)) : mix(a[k], b[k], t)]))
/** f is the part of the day: light from 0 to 2/3, dark after that. */
function timeOf(f) {
  const light = f < 2 / 3, a = (light ? f * 1.5 : (f - 2 / 3) * 3) * Math.PI, high = Math.sin(a), sun = [a * .92 + .12, clamp(high, .12, 1) * 1.05]
  const T = light ? high < .3 ? blend(blend(TIMES.night, TIMES.evening, .45), TIMES.evening, smooth(0, .3, high)) : blend(TIMES.evening, TIMES.day, smooth(.3, .62, high)) : blend(blend(TIMES.night, TIMES.evening, .45), TIMES.night, smooth(0, .22, high))
  const fade = smooth(0, .12, high); T.sun = T.sun.map(v => v * (.15 + .85 * fade)); return { T, night: light ? 0 : 1, sunAt: [-sun[0] + Math.PI, sun[1]] }
}
let view
function draw(o) { // o: eye, target, fov, time, when, sunAt [turn, height], under, reach
  const w = canvas.width, h = canvas.height, { T, night, sunAt: [a, b] } = timeOf(o.day), toSun = [Math.cos(b) * Math.cos(a), Math.sin(b), Math.cos(b) * Math.sin(a)]; targets(w, h)
  const V = look(o.eye, o.target), cam = mul(lens(o.fov, w / h, .08, 900), V), R = o.reach || 62, f = unit(sub(o.target, o.eye)), mid = o.eye.map((v, i) => v + f[i] * R * .72), sv = look(mid.map((v, i) => v + toSun[i] * 160), mid), t = 2 * R / 2048; sv[12] = Math.round(sv[12] / t) * t; sv[13] = Math.round(sv[13] / t) * t; const sunM = mul(ortho(R, 1, 340), sv); view = { cam, w, h }
  const all = [...lands.values()].filter(l => l.vao), near = all.filter(l => seen(cam, l)); view.lands = near.length
  upload(live); upload(haze); upload(hand)
  gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.depthMask(true); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, tilesTex)
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuf); gl.viewport(0, 0, 2048, 2048); gl.clear(gl.DEPTH_BUFFER_BIT); gl.useProgram(pShadow.p); gl.uniformMatrix4fv(pShadow.at('cam'), false, sunM); gl.uniform1i(pShadow.at('tiles'), 0); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2); paint(live); gl.useProgram(pShadowLand.p); gl.uniformMatrix4fv(pShadowLand.at('cam'), false, sunM); gl.uniform1i(pShadowLand.at('tiles'), 0); paintLand(pShadowLand, all.filter(l => Math.hypot(l.x * 16 + 8 - mid[0], l.z * 16 + 8 - mid[2]) < R + 30)); gl.disable(gl.POLYGON_OFFSET_FILL)
  gl.bindFramebuffer(gl.FRAMEBUFFER, big.f); gl.viewport(0, 0, w, h); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  const common = p => { gl.useProgram(p.p); gl.uniform3fv(p.at('zen'), T.zen); gl.uniform3fv(p.at('hor'), T.hor); gl.uniform3fv(p.at('sunCol'), T.sun); gl.uniform3fv(p.at('toSun'), toSun); gl.uniform1f(p.at('night'), night); gl.uniform1f(p.at('time'), o.time); gl.uniform1f(p.at('under'), o.under || 0) }
  common(pSky); const V0 = V.slice(); V0[12] = V0[13] = V0[14] = 0; gl.uniformMatrix4fv(pSky.at('back'), false, inverse(mul(lens(o.fov, w / h, .08, 900), V0))); gl.bindVertexArray(null); gl.depthMask(false); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true)
  const ready = p => { common(p); const set1 = (n, v) => gl.uniform1f(p.at(n), v); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(p.at('tiles'), 0); gl.uniform1i(p.at('shade'), 1); gl.uniformMatrix4fv(p.at('cam'), false, cam); gl.uniformMatrix4fv(p.at('sunM'), false, sunM); gl.uniform3fv(p.at('eye'), o.eye); gl.uniform3fv(p.at('amb'), T.amb); gl.uniform3f(p.at('shift'), 0, 0, 0); set1('fog', o.fog || T.fog); set1('alpha', 1); set1('gain', (o.warm || 1) * (.93 + .07 * Math.sin(o.time * 7) * Math.sin(o.time * 4.3))); set1('mode', 0); return set1 }
  let p = pLand, set1 = ready(p); paintLand(p, near); p = pMain; set1 = ready(p); paint(live)
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  if (!o.under) { gl.enable(gl.CULL_FACE); set1('mode', 2); set1('alpha', .9); const wide = CLOUDS * 9, move = o.time * .8; for (const i of [-1, 0]) for (const j of [-1, 0]) { gl.uniform3f(p.at('shift'), Math.round((o.eye[0] - move) / wide) * wide + move + i * wide, 0, Math.round(o.eye[2] / wide) * wide + j * wide); paint(clouds) } gl.disable(gl.CULL_FACE) }
  if (!o.under) { p = pLand; set1 = ready(p); set1('mode', 1); paintLand(p, near, true); p = pMain; set1 = ready(p) }
  gl.uniform3f(p.at('shift'), 0, 0, 0)
  set1('mode', 3); set1('alpha', .6); gl.depthMask(false); gl.enable(gl.CULL_FACE); paint(haze); gl.disable(gl.CULL_FACE); gl.depthMask(true); gl.disable(gl.BLEND)
  if (hand.n) { gl.clear(gl.DEPTH_BUFFER_BIT); set1('mode', 0); set1('alpha', 1); gl.uniformMatrix4fv(p.at('cam'), false, mul(lens(.95, w / h, .02, 10), V)); paint(hand) }
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, big.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, big.t[0].f); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
  gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(null); gl.useProgram(pBlur.p); gl.uniform1i(pBlur.at('pic'), 0); let from = big.t[0]; for (let i = 0; i < 6; i++) { const to = big.t[1 + i % 2], s = 1 + (i >> 1); gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); gl.viewport(0, 0, to.w, to.h); gl.bindTexture(gl.TEXTURE_2D, from.t); gl.uniform1f(pBlur.at('first'), i ? 0 : 1); gl.uniform2f(pBlur.at('dir'), i % 2 ? 0 : s / to.w, i % 2 ? s / to.h : 0); gl.drawArrays(gl.TRIANGLES, 0, 3); from = to }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.useProgram(pLast.p); gl.uniform1i(pLast.at('pic'), 0); gl.uniform1i(pLast.at('shine'), 1); gl.uniform1f(pLast.at('bright'), T.bright * (o.bright || 1)); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, from.t); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, big.t[0].t); gl.drawArrays(gl.TRIANGLES, 0, 3)
}
const onScreen = ([x, y, z]) => { const m = view.cam, w = m[3] * x + m[7] * y + m[11] * z + m[15]; return w < .1 ? null : [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w * .5 + .5, .5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * .5] }
