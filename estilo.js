// Apariencia del panel: estilos, iconos y barras de señal. Regla: el verde es para lo que se toca,
// dónde estás y lo conectado; rojo = SOLO fallas o borrar, ámbar = pendiente, gris = apagado.
const CSS = `
:root{color-scheme:dark;--bg:#050A18;--surface:#0E1219;--raised:#1B2230;--line:#262E3D;--text:#F4F6FA;--muted:#A8B1C2;--blue:#1560F5;--sky:#4C93FF;--fail:#FF6B70;--ok:#2BE38A;--warn:#F6BD4B;--gold-light:var(--text);--bar:64px}
*{box-sizing:border-box}
html{background:var(--bg);overflow-x:clip;-webkit-text-size-adjust:100%;text-size-adjust:100%}
body::before{content:"";position:fixed;z-index:-1;inset:0;background:radial-gradient(120% 50% at 100% 0,#0B234D99,transparent 60%),url("data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%27300%27%20height=%27330%27%20viewBox=%270%200%20300%20330%27%20fill=%27none%27%20stroke=%27%238FAAD9%27%20stroke-opacity=%27.085%27%20stroke-width=%272%27%20stroke-linecap=%27round%27%20stroke-linejoin=%27round%27%3E%3Cpath%20d=%27M20%2030h50a10%2010%200%200%201%2010%2010v26a10%2010%200%200%201-10%2010H42L26%2090V76h-6a10%2010%200%200%201-10-10V40a10%2010%200%200%201%2010-10zM30%2053h.1M45%2053h.1M60%2053h.1%27/%3E%3Cg%20transform=%27rotate(14%20150%2050)%27%3E%3Crect%20x=%27130%27%20y=%2718%27%20width=%2738%27%20height=%2766%27%20rx=%278%27/%3E%3Cpath%20d=%27M144%2074h10%27/%3E%3C/g%3E%3Cg%20transform=%27rotate(-10%20240%2060)%27%3E%3Crect%20x=%27212%27%20y=%2740%27%20width=%2756%27%20height=%2740%27%20rx=%278%27/%3E%3Ccircle%20cx=%27240%27%20cy=%2761%27%20r=%2711%27/%3E%3Cpath%20d=%27M226%2040l5-8h18l5%208%27/%3E%3C/g%3E%3Cg%20transform=%27rotate(-12%2050%20170)%27%3E%3Cpath%20d=%27M50%20136l30%2016v34l-30%2016-30-16v-34zM20%20152l30%2016%2030-16M50%20168v34%27/%3E%3C/g%3E%3Cpath%20d=%27M150%20130l7%2020%2020%207-20%207-7%2020-7-20-20-7%2020-7z%27/%3E%3Cg%20transform=%27rotate(12%20245%20165)%27%3E%3Crect%20x=%27215%27%20y=%27146%27%20width=%2758%27%20height=%2740%27%20rx=%277%27/%3E%3Cpath%20d=%27M215%20159h58M224%20175h14%27/%3E%3C/g%3E%3Cpath%20d=%27M20%20290v-14M34%20290v-26M48%20290v-38M62%20290v-50%27/%3E%3Cg%20transform=%27rotate(-8%20150%20260)%27%3E%3Cpath%20d=%27M182%20236l-66%2024%2025%2010%2010%2025zM141%20270l41-34%27/%3E%3C/g%3E%3Cpath%20d=%27M222%20262h46v34h-46zM216%20262l8-20h42l8%2020M238%20296v-18h14v18%27/%3E%3C/svg%3E") 0 0/300px 330px,#020305;pointer-events:none}
body{position:relative;isolation:isolate;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text);max-width:720px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 20px) 16px calc(env(safe-area-inset-bottom) + var(--bar) + 32px)}
a{color:var(--text);text-underline-offset:3px;text-decoration-color:var(--muted)}
:focus-visible{outline:3px solid var(--warn);outline-offset:2px}
h1{font-size:30px;line-height:1.15;font-weight:750;letter-spacing:-.02em;margin:4px 0 6px;overflow-wrap:anywhere}
h2{font-size:18px;line-height:1.3;font-weight:700;margin:0 0 12px}
h3{font-size:16px;font-weight:700;margin:0 0 4px}
section h3{margin:16px 0 6px}
p{margin:8px 0 12px}
body>p{color:var(--muted)}
small{font-size:14px;color:var(--muted)}
hr{border:0;border-top:1px solid var(--line);margin:20px 0}
section{background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:20px 18px;margin:16px 0}
label{display:block;font-size:15px;font-weight:600;margin:16px 0 6px}
input,textarea,select{width:100%;min-height:48px;padding:11px 13px;background:var(--bg);color:var(--text);border:1px solid #566078;border-radius:12px;font:inherit;font-size:16px}
input:focus,textarea:focus,select:focus{outline:none;border-color:var(--sky);box-shadow:0 0 0 1px var(--sky)}
input::placeholder,textarea::placeholder{color:#8B919E}
input[type=checkbox]{flex:none;width:22px;height:22px;min-height:0;accent-color:var(--ok);margin:0 12px 0 0}
input[type=file]{padding:9px;color:var(--muted)}
textarea{resize:vertical;min-height:88px}
button,.pay,.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:11px 20px;border:0;border-radius:14px;background:var(--blue);color:#fff;font:inherit;font-weight:700;text-align:center;text-decoration:none;cursor:pointer}
button:active,.pay:active,.btn:active{filter:brightness(.82)}
button:disabled{opacity:.45;cursor:not-allowed}
button.ghost,button.warnb,.btn.ghost{background:var(--raised);color:var(--text);box-shadow:inset 0 0 0 1px #34405A}
button.danger{background:none;color:var(--fail);box-shadow:inset 0 0 0 1px #7A3A40}
form{margin:0}
form>button,form>section>button,section form>button{margin-top:18px}
.row form>button,.inline>button,.row>button,form.row>button{margin-top:0}
.inline{display:inline-block;margin:8px 6px 0 0}
.row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:12px}
.row>input{flex:1;min-width:140px}
.pay{display:flex;margin:16px 0;font-size:17px}
.chk{display:flex;align-items:center;min-height:48px;margin:4px 0;font-weight:500}
.grps{display:grid;gap:2px;margin:8px 0}
.grp{display:flex;align-items:center;min-height:48px;margin:0;padding:8px 0;border-bottom:1px solid var(--line);font-weight:500}
.days{display:grid;grid-template-columns:repeat(4,1fr);margin:8px 0}
.card{display:block;background:#141A25;border:1px solid var(--line);border-radius:14px;padding:14px;color:var(--text);text-decoration:none}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.card p{margin:6px 0;font-size:15px}
.card h3{margin:0 0 4px}
.log{white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.55;background:var(--bg);border-radius:10px;padding:12px;max-height:300px;overflow:auto}
p[role=status]{padding:13px 15px;background:var(--raised);color:var(--text);border-radius:12px}
summary{cursor:pointer}
summary::marker{color:var(--muted)}
[hidden]{display:none!important}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:12px 4px;border-bottom:1px solid var(--line);text-align:right}
th{font-size:14px;color:var(--muted);font-weight:600}
th:first-child,td:first-child{text-align:left}
.prod{display:flex;gap:14px;margin:10px 0}.prod img{width:88px;height:88px;object-fit:cover;border-radius:8px;flex:none}.prod>div{min-width:0}

/* Estados */
.badge{display:inline-flex;align-items:center;gap:7px;font-size:14px;font-weight:600;white-space:nowrap;color:var(--muted)}
.badge::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor}
.badge.ok{color:var(--ok)}.badge.warn{color:var(--warn)}.badge.bad{color:var(--fail)}
.badge+.badge{margin-left:14px}
.sig{flex:none;width:30px;height:26px}.sig .b{fill:#4A505D}
.sig.ok .b{fill:var(--ok)}.sig.warn .b.on{fill:var(--warn)}.sig .x{stroke:var(--fail);stroke-width:3;stroke-linecap:round}

/* Encabezado y regreso */
.head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.head h1{margin:0}
.head .btn{flex:none;padding:10px 16px}
.brand{font-size:15px;font-weight:650;color:var(--muted);margin:0 0 14px}
.back{display:inline-flex;align-items:center;gap:4px;min-height:44px;margin:-8px 0 2px -6px;color:var(--muted);text-decoration:none;font-weight:600}
.back svg{width:22px;height:22px}
.line-head{display:flex;align-items:center;gap:14px;margin:4px 0 14px}
.line-head .sig{width:44px;height:38px}.line-head h1{font-size:27px;margin:0 0 2px}

/* Resumen de estados */
.sum{display:flex;margin:16px 0;padding:0;list-style:none;background:var(--surface);border:1px solid var(--line);border-radius:18px}
.sum li{flex:1;padding:13px 6px 12px;text-align:center;font-size:13px;line-height:1.25;color:var(--muted)}
.sum li+li{box-shadow:inset 1px 0 0 var(--line)}
.sum b{display:block;font-size:24px;line-height:1.2;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums}
.sum .ok b{color:var(--ok)}.sum .warn b{color:var(--warn)}.sum .bad b{color:var(--fail)}

/* Aviso que pide actuar */
.alert{display:flex;align-items:center;gap:14px;margin:14px 0;padding:14px 16px;border-radius:16px;background:#35171A;color:#FFE3E4}
.alert>div{flex:1;min-width:0}.alert b{display:block}.alert small{color:#F2B9BC}
.alert .btn{flex:none;background:#fff;color:#1B0507;padding:9px 15px;min-height:44px}

/* Listas agrupadas: números y opciones */
.mt{font-size:15px;color:var(--muted);font-weight:600;margin:26px 4px 8px}
.tiles,.lines{background:var(--surface);border:1px solid var(--line);border-radius:18px;overflow:hidden}
.tile,.line{display:flex;align-items:center;gap:14px;min-height:64px;padding:11px 14px 11px 16px;color:var(--text);text-decoration:none;position:relative}
.tile:active,.line:active{background:var(--raised)}.bar a:active,.back:active,.tabs a:active{opacity:.55}
a,button,label,summary,input,select{touch-action:manipulation;-webkit-tap-highlight-color:transparent}
html.go::before{content:"";position:fixed;z-index:9;top:env(safe-area-inset-top);left:0;height:3px;width:100%;background:var(--sky);transform-origin:left;animation:go 6s cubic-bezier(.1,.8,.2,1) forwards}
@keyframes go{from{transform:scaleX(.08)}to{transform:scaleX(.95)}}
[aria-busy]::after{content:"";width:16px;height:16px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:spin .7s linear infinite}
@keyframes spin{to{transform:rotate(1turn)}}
.tile+.tile::before,.line+.line::before{content:"";position:absolute;top:0;left:60px;right:0;border-top:1px solid var(--line)}
.ic{flex:none;width:30px;height:30px;display:grid;place-items:center;color:var(--sky)}
.ic svg{width:27px;height:27px}.ic svg rect,.ic svg circle,.empty svg rect{fill:currentColor;fill-opacity:.18}
.title{display:flex;align-items:center;gap:12px;margin:4px 0 6px}.title h1{margin:0}.title .ic,.title .ic svg{width:36px;height:36px}
.empty{display:grid;justify-items:center;gap:6px;padding:14px 0;text-align:center;color:var(--muted)}.empty svg{width:44px;height:44px;color:#6F7C94}.empty p{margin:0}
/* Asistente */
.chat{display:flex;flex-direction:column;gap:10px;margin:16px 0}
.msg{max-width:86%;padding:11px 15px;border-radius:18px;white-space:pre-wrap;overflow-wrap:anywhere}
.msg.bot{align-self:flex-start;background:var(--surface);border:1px solid var(--line);border-bottom-left-radius:6px}
.msg.yo{align-self:flex-end;background:var(--blue);color:#fff;border-bottom-right-radius:6px}
.msg a{display:flex;align-items:center;min-height:44px;margin-top:4px;color:var(--sky);font-weight:650;text-decoration:none}
.ask{position:sticky;bottom:calc(var(--bar) + env(safe-area-inset-bottom));flex-wrap:nowrap;padding:12px 0;background:var(--bg)}.ask input{min-width:0}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
.chips button{min-height:44px;padding:8px 14px;border-radius:22px;font-size:15px;font-weight:600;width:auto;background:var(--surface);color:var(--text);box-shadow:inset 0 0 0 1px #34405A}
.note{padding:12px 14px;border-radius:12px;background:#2B2210;color:#FFDF9E;font-size:15px}
.tile .tx,.line .tx{flex:1;min-width:0}
.tile b,.tile small,.line b,.line small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tile b,.line b{font-weight:650}
.line b{white-space:normal;overflow-wrap:anywhere;font-size:17px}.tile small{white-space:normal}
.line .st{display:flex;flex-wrap:wrap;gap:2px 14px;margin-top:4px}.line .st .badge+.badge{margin-left:0}
.chev{flex:none;width:18px;height:18px;color:#7C8290}
.count{flex:none;min-width:24px;padding:2px 8px;border-radius:12px;background:var(--warn);color:#1D1400;font-size:14px;font-weight:700;text-align:center}
.find{margin:0 0 12px}
.tabs{display:flex;gap:4px;margin:14px 0;padding:4px;background:var(--surface);border:1px solid var(--line);border-radius:12px}
.tabs a{flex:1;display:grid;place-items:center;min-height:44px;padding:6px 8px;border-radius:9px;color:var(--muted);font-size:14px;line-height:1.2;font-weight:600;text-align:center;text-decoration:none}
.tabs a.on{background:var(--raised);color:var(--text)}

/* Encender o apagar, grupos que se abren e inventario */
.power{display:flex;align-items:center;gap:14px;margin:14px 0;padding:14px 16px;border-radius:18px;background:var(--surface);border:1px solid var(--line)}
.power>div{flex:1;min-width:0}.power b{display:block;font-size:18px}.power.on b{color:var(--ok)}
form.power>button{width:auto;margin:0;flex:none}
.group,.stock{background:var(--surface);overflow:hidden}
.group{margin:10px 0;border:1px solid var(--line);border-radius:18px}
.group>summary,.stock>summary{display:flex;align-items:center;gap:14px;min-height:64px;padding:11px 14px 11px 16px;list-style:none}
summary::-webkit-details-marker{display:none}
.group summary .tx,.stock summary .tx{flex:1;min-width:0}.group summary b,.group summary small,.stock summary b,.stock summary small{display:block}
details>summary .chev{transition:transform .15s}details[open]>summary .chev{transform:rotate(90deg)}
.group>.tiles{border:0;border-top:1px solid var(--line);border-radius:0;background:#0A0D13}
.group>form,.group>.pad{padding:4px 16px 18px}
.stock+.stock{border-top:1px solid var(--line)}.stock>div{padding:0 16px 16px}
.code{font-weight:700;letter-spacing:.06em;font-variant-numeric:tabular-nums}
.copy{width:100%;margin-top:12px}
.more{margin:18px 0 0;border-top:1px solid var(--line)}.more>summary{display:flex;align-items:center;min-height:52px;color:var(--sky);font-weight:650;list-style:none}
.more>summary::after{content:"+";margin-left:auto;font-size:24px;font-weight:400}.more[open]>summary::after{content:"−"}
.more+.more{margin-top:0}
.chk{justify-content:space-between;flex-direction:row-reverse;gap:14px}.chk>input[type=checkbox]{appearance:none;-webkit-appearance:none;position:relative;width:52px;height:32px;margin:0;padding:0;border:0;border-radius:16px;background:#4A5368;cursor:pointer}
.chk>input[type=checkbox]::after{content:"";position:absolute;top:3px;left:3px;width:26px;height:26px;border-radius:50%;background:#fff;transition:transform .15s}
.chk>input[type=checkbox]:checked{background:#1E4D9E}.chk>input[type=checkbox]:checked::after{transform:translateX(20px)}
.chk>input[type=checkbox]:focus-visible{outline:3px solid var(--warn);outline-offset:2px;box-shadow:none}
.days .chk{flex-direction:column;justify-content:center;gap:4px;font-size:14px}.days .chk>input[type=checkbox]{appearance:auto;-webkit-appearance:auto;width:24px;height:24px;background:none}.days .chk>input[type=checkbox]::after{content:none}

/* Barra de navegación: abajo en el celular, al lado en pantallas grandes */
html::after{content:"";position:fixed;z-index:8;top:0;left:0;right:0;height:env(safe-area-inset-top);background:var(--bg);pointer-events:none}
.bar{position:fixed;z-index:5;left:0;right:0;bottom:0;display:flex;background:#0A0D13;border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom)}
.bar a{flex:1;min-height:var(--bar);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;color:var(--muted);font-size:12px;font-weight:600;text-decoration:none;position:relative}
.bar svg{width:25px;height:25px}
.bar a.on{color:#fff}.bar a.on svg{color:var(--sky)}
.bar a.on::after{content:"";position:absolute;bottom:0;left:22%;right:22%;height:3px;border-radius:3px 3px 0 0;background:var(--sky)}
.bar .count{position:absolute;top:7px;left:calc(50% + 7px);min-width:19px;padding:0 5px;font-size:12px;line-height:19px}
.auth{min-height:calc(100svh - 120px);display:flex;flex-direction:column;justify-content:center;max-width:420px;margin:0 auto}
.auth .mark{width:58px;height:50px;margin:0 0 18px}
.auth .top{user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:manipulation}.auth h1{margin:0}.auth .tag{color:var(--muted);margin:4px 0 0}
.auth section{margin:24px 0 0}.auth button{width:100%}
.auth .foot{color:var(--muted);font-size:14px;text-align:center;margin-top:22px}
@media(max-width:600px){form>button,form>section>button,section form>button{width:100%}.row form,.row>a{flex:1}.row>a>button{width:100%}.inline>button,form.row>button{width:auto}}
@media(min-width:900px){body{padding-left:120px;max-width:860px;padding-bottom:48px}.bar{top:0;right:auto;width:104px;flex-direction:column;justify-content:flex-start;gap:6px;padding:24px 0;border:0;border-right:1px solid var(--line)}.bar a{flex:none}.bar a.on::after{top:12px;bottom:12px;left:0;right:auto;width:3px;height:auto;border-radius:0 3px 3px 0}.auth{padding-right:104px}}
@media(prefers-reduced-motion:no-preference){.tile,.line,button,.btn{transition:background-color .12s,filter .12s}}
/* ---- Vidrio oscuro con borde verde encendido ---- */
:root{--surface:#0B1226;--raised:#142042;--line:#222730;--muted:#B0B5BD;--blue:#1560F5;--sky:#4C93FF;--ok:#2BE38A;--glass:linear-gradient(165deg,#16191E 0,#0B1112 36%,#07090C 100%);--edge:linear-gradient(140deg,#1F4C9A 0,#3A3F47 26%,#2C3038 66%,#174CA8 90%,#2B6EE3 100%)}
h1{background:linear-gradient(180deg,#fff 40%,#D5DBE6);-webkit-background-clip:text;background-clip:text;color:transparent}
section,.tiles,.lines,.sum,.group,.power,.tabs{border:1.5px solid transparent;border-radius:24px;background:var(--glass) padding-box,var(--edge) border-box;box-shadow:8px 10px 30px -18px #1456C8}
.group{border-radius:22px;margin:12px 0}.tabs{border-radius:16px}.tabs a.on{background:#08327A;color:#fff}
.group>.tiles{background:#07090C;box-shadow:none;border:0;border-top:1px solid var(--line);border-radius:0}
.card{background:#0F1217;border-color:#283243;border-radius:16px}.log{background:#040508;border:1px solid var(--line)}
.sum li:first-child{border-radius:22px 0 0 22px}
.tile,.group>summary{min-height:76px;gap:16px;padding:12px 16px 12px 14px}
.ic{width:50px;height:50px;border:1.5px solid transparent;border-radius:14px;background:linear-gradient(160deg,#0A162A,#050910) padding-box,linear-gradient(145deg,#1D3F7A,#12213A 55%,#1A396E) border-box}
.ic svg{width:29px;height:29px;stroke:url(#neon);stroke-width:2}.ic svg rect,.ic svg circle{fill:#2B6EE3;fill-opacity:.2}
.tile b,.group summary b{font-size:17px;line-height:1.3}.tile b{white-space:normal}.tile small{line-height:1.35}
html::after{background:#000000C0}
.tile+.tile::before,.line+.line::before{left:16px;right:16px}
.chev{width:22px;height:22px;color:#C3C7CD;stroke-width:2.4}
.title .ic,.title .ic svg{width:50px;height:50px}.title .ic svg{width:29px;height:29px}
.mt{display:flex;align-items:center;gap:12px;margin:26px 4px 10px;font-size:18px;font-weight:700;color:var(--text)}
.mt::after{content:"";flex:1;height:2px;border-radius:2px;background:linear-gradient(90deg,#1456C8,#4F8AF0 22%,#1456C8 45%,transparent)}
.mt svg{flex:none;width:36px;height:36px;stroke:url(#neon);stroke-width:1.8}.mt.big{font-size:23px;margin-top:28px}
.video{display:block;width:100%;max-height:70vh;border-radius:14px;background:#050A18}progress{display:block;width:100%;height:10px;margin:14px 0 0;accent-color:var(--sky)}
.stock summary .badge{margin-top:5px}
p.official{margin:12px 0 0;color:var(--ok)}button.official{width:100%}
.stock>div .btn{display:flex;align-items:center;justify-content:center}
.me{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:14px 0 6px}.me h1{font-size:44px;margin:0 0 10px}
.pill{display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:5px 15px 5px 11px;border:1.5px solid #2A3851;border-radius:20px;background:#0B0F15;font-size:15px}
.pill svg{width:20px;height:20px;stroke:url(#neon);stroke-width:2.2}
.mark-chat{flex:none;width:118px;height:118px;margin:-4px -6px 0 0;filter:drop-shadow(0 0 16px #1456C899)}
button,.pay,.btn{background:linear-gradient(180deg,#093582,#052864);box-shadow:inset 0 1px 0 #7DA7F070,0 6px 20px -10px #1456C8}
button.ghost,button.warnb,.btn.ghost,.chips button{background:#10141A;box-shadow:inset 0 0 0 1.5px #354258}
button.danger{background:#1A0A12;box-shadow:inset 0 0 0 1.5px #8A3A44}
.alert{border:1.5px solid #8A2F3A;background:#2A0D14}.alert .btn{background:#fff;box-shadow:none}
input,textarea,select{background:#06080B;border-color:#5C677A}
.msg.bot{background:#10141A;border-color:#283243}.ask{background:#050A18}p[role=status]{border:1px solid #2C436A}
/* La barra flota y la sección activa se enciende */
@media(max-width:899px){
:root{--bar:78px}
.bar{left:10px;right:10px;bottom:calc(env(safe-area-inset-bottom) + 8px);padding:0;border:1.5px solid transparent;border-radius:28px;background:linear-gradient(180deg,#12151A,#0A0C10) padding-box,linear-gradient(180deg,#3A3F47,#252930) border-box;box-shadow:0 0 0 12px #000000B8,0 -14px 30px 8px #000000B8}
.bar a{min-height:62px;font-size:13px;color:#C9CDD3;border:1.5px solid transparent;border-radius:26px}
.bar a+a::before{content:"";position:absolute;left:-1px;top:16px;bottom:16px;width:1px;background:#333840}
.bar a.on{background:linear-gradient(180deg,#0B1A34,#071020) padding-box,linear-gradient(180deg,#1F4C9A,#2B6EE3) border-box;box-shadow:0 0 20px -5px #2B6EE3}
.bar a.on::before,.bar a.on+a::before,.bar a.on::after{content:none}
.bar a.on{color:var(--sky)}.bar a.on svg{stroke:url(#neon);stroke-width:2.2}
body{padding-bottom:calc(env(safe-area-inset-bottom) + var(--bar) + 40px)}
.ask{bottom:calc(var(--bar) + env(safe-area-inset-bottom) + 8px)}}
@media(min-width:900px){.bar{background:#0A0C10}.bar a.on svg{stroke:url(#neon)}}
`;

const svg = (d, cls = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls ? ` class="${cls}"` : ''}>${d}</svg>`;
const PATHS = {
  lineas: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  solicitudes: '<path d="M6.500 4h11A2.500 2.500 0 0 1 20 6.500v7a2.500 2.500 0 0 1-2.500 2.500H11l-5 4v-4a2 2 0 0 1-2-2V6.500A2.500 2.500 0 0 1 6.500 4z"/><path d="M8.500 10h.01M12 10h.01M15.500 10h.01" stroke-width="2.600"/>', ayuda: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8.5 10.5h7"/>',
  inventario: '<path d="M12 3l8 4.500v9L12 21l-8-4.500v-9z"/><path d="M4 7.500l8 4.500 8-4.500M12 12v9"/>',
  asistente: '<path d="M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800zM19 16v4M17 18h4"/>',
  mas: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  configurar: '<path d="M4 10v10h16V10M3 10l2-6h14l2 6zM10 20v-5h4v5"/>',
  conocimiento: '<path d="M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14"/>',
  pendientes: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 16.8v.1"/>',
  respuestas: '<path d="M3 5h13v9H8l-5 4z"/><path d="M19 9h2v11l-4-3h-6"/>',
  persona: '<circle cx="12" cy="8" r="4"/><path d="M4 21c.5-4 3.5-6 8-6s7.5 2 8 6"/>',
  respeto: '<path d="M4 5h16v11H9l-5 4z"/><path d="M9 8l6 5M15 8l-6 5"/>',
  agenda: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4M9 15l2 2 4-4"/>',
  catalogo: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M4 18l5-4 3 2 4-4 5 4"/>',
  resumen: '<path d="M5 20v-7M12 20V4M19 20v-11"/>',
  grupos: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.3-4 2.700-6 6.5-6s6.200 2 6.5 6M16 4.800a3.5 3.5 0 0 1 0 6.400M18 14.500c2.200.7 3.300 2.5 3.5 5.5"/>',
  avisos: '<circle cx="12" cy="13" r="8"/><path d="M12 8.500V13l3 2M5 3L2.5 5.500M19 3l2.5 2.5"/>',
  moderacion: '<path d="M12 3l8 3v6c0 4.5-3 7.5-8 9-5-1.5-8-4.5-8-9V6z"/>',
  contactos: '<path d="M4 10v4h3l8 4V6l-8 4zM18.5 9a4 4 0 0 1 0 6"/>',
  historial: '<path d="M4 12a8 8 0 1 0 2.5-5.800L4 8.500M4 4v4.500h4.500M12 8v4.500l3 1.5"/>',
  conexion: '<path d="M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-5.700-5.700L12 7.200M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 5.700 5.700l1.300-1.400"/>',
  perfil: '<path d="M4 20l1-4.500L16 4.500l3.5 3.500L8.5 19z"/>',
  renta: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  avanzado: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  eliminar: '<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/>',
  pagos: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h3"/>',
  respaldo: '<path d="M12 3v11M8 10.500l4 4 4-4M4 17v4h16v-4"/>',
  telegram: '<path d="M21 4L3 11l6 2.500L11.5 20l3-4.5 4.5 3z"/>',
  clave: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  tutorial: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10.500 9l4.500 3-4.500 3z"/>',
  sugerencias: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900c.700.600 1 1.300 1 2.100h5c0-.800.300-1.500 1-2.100A6 6 0 0 0 12 3z"/>',
  corona: '<path d="M4 8l4 4 4-7 4 7 4-4-2 11H6z"/>',
  ajustes: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.500l1.300 2.900 2.500.7 2.700-1.500 1.900 1.900-1.500 2.700.7 2.500 2.900 1.300-2.900 1.300-.7 2.500 1.500 2.700-1.900 1.900-2.700-1.500-2.500.7L12 21.500l-1.300-2.900-2.500-.7-2.700 1.500-1.900-1.900 1.500-2.700-.7-2.500L1.500 12l2.900-1.300.7-2.500-1.500-2.700 1.900-1.900 2.700 1.500 2.500-.7z"/>',
  agregar: '<path d="M12 5v14M5 12h14"/>'
};
const icon = k => svg(PATHS[k] || PATHS.avanzado);
const chevron = svg('<path d="M9 5l7 7-7 7"/>', 'chev');
const backIcon = svg('<path d="M15 5l-7 7 7 7"/>');
// Barras de señal: ok (conectado), warn (vinculando), bad (se cayó) u off (sin vincular).
const signal = (st, cls = '') => `<svg class="sig ${st}${cls ? ' ' + cls : ''}" viewBox="0 0 30 26" aria-hidden="true">${[[1, 18, 7], [8.5, 13, 12], [16, 7, 18], [23.5, 1, 24]].map(([x, y, h], n) => `<rect class="b${n < 2 ? ' on' : ''}" x="${x}" y="${y}" width="5.5" height="${h}" rx="1.5"/>`).join('')}${st === 'bad' ? '<path class="x" d="M3 2l9 9M12 2l-9 9"/>' : ''}</svg>`;
// Degradado que usan los iconos (stroke:url(#neon)).
const DEFS = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><linearGradient id="neon" gradientUnits="userSpaceOnUse" x1="4" y1="3" x2="20" y2="21"><stop stop-color="#4F8AF0"/><stop offset="1" stop-color="#1253C4"/></linearGradient></defs></svg>';
// Emblema propio de la app: globo de chat con las barras de señal.
const EMBLEM = '<svg class="mark-chat" viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="em" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#2360C8"/><stop offset="1" stop-color="#04245C"/></linearGradient></defs><path d="M30 14h60a18 18 0 0 1 18 18v40a18 18 0 0 1-18 18H62L40 108V90H30a18 18 0 0 1-18-18V32a18 18 0 0 1 18-18z" fill="url(#em)" stroke="#EAEFF7" stroke-width="5" stroke-linejoin="round"/><g fill="#fff"><rect x="33" y="58" width="9" height="14" rx="3"/><rect x="48" y="49" width="9" height="23" rx="3"/><rect x="63" y="40" width="9" height="32" rx="3"/><rect x="78" y="31" width="9" height="41" rx="3"/></g></svg>';
module.exports = { CSS, DEFS, EMBLEM, icon, chevron, backIcon, signal };
