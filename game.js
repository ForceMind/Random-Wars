// ====== 随机战争 - 游戏逻辑 ======
(() => {
  // ====== 基础设置 ======
  const W = 30;                 // 地图宽(格)
  const H = 18;                 // 地图高(格)
  const TILE = 30;              // 每格像素
  const SPEED = 1.5;            // 单位速度 (像素/帧) - 降低速度使移动更自然
  const TURN_COOLDOWN = 30;     // 转向冷却帧数
  const DIRS = Array.from({length:12}, (_,i)=> i*Math.PI/6); // 12方向（每30°）

  const TILE_TYPE = { EMPTY:0, TREE:1, MOUNTAIN:2, BUILDING:3 };
  const OWNERS = { NONE:-1 };
  const BUILD = { TOWN: 'town', HOUSE:'house', BARRACKS:'barracks' };
  const COST = { HOUSE_G:10, BARRACKS_W:15, BULLDOZE_G:2 };

  const COLORS = [ '#ff6b6b', '#4ecdc4', '#6c8cff', '#f7b731' ]; // 玩家主色

  // ====== 画布 ======
  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d');

  // ====== 地图状态 ======
  const map = []; // {type, owner, building?, resource?}
  const players = []; // Player[]
  const units = []; // Unit[]

  let running = false;
  let selected = {x:-1,y:-1};
  let bulldozeMode = false;

  // ====== 工具函数 ======
  const idx = (x,y)=> y*W + x;
  const inBounds = (x,y)=> x>=0 && y>=0 && x<W && y<H;
  const rnd = (a,b)=> Math.random()*(b-a)+a;
  const choice = arr => arr[(Math.random()*arr.length)|0];
  const dist = (x1,y1,x2,y2)=> Math.sqrt((x2-x1)**2 + (y2-y1)**2);

  // 随机不规则地形：周围山地/湖泊装饰
  function generateMap() {
    map.length = 0;
    for (let y=0;y<H;y++) for (let x=0;x<W;x++) {
      let t = { type: TILE_TYPE.EMPTY, owner: OWNERS.NONE, building:null };
      // 随机植被
      if (Math.random()<0.08) t.type = TILE_TYPE.TREE;
      // 边缘障碍，形成不规则
      if ((x===0||y===0||x===W-1||y===H-1) && Math.random()<0.7) t.type = TILE_TYPE.MOUNTAIN;
      map[idx(x,y)] = t;
    }
    // 中央空场
    for(let y=6;y<12;y++) for(let x=11;x<20;x++) map[idx(x,y)].type = TILE_TYPE.EMPTY;
  }

  // 玩家结构
  function createPlayer(id, baseX, baseY) {
    const p = {
      id,
      color: COLORS[id%COLORS.length],
      gold: 0,
      wood: 0,
      alive: true,
      town: {x:baseX, y:baseY},
    };
    // 放置主建筑
    ownTile(baseX,baseY,id);
    placeBuilding(baseX,baseY, BUILD.TOWN, id);
    // 给予四周领地
    [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]].forEach(([dx,dy])=> {
      if(inBounds(baseX+dx,baseY+dy)) ownTile(baseX+dx,baseY+dy,id);
    });
    // 初始农夫
    spawnUnit('farmer', baseX+0.5, baseY+0.5, id);
    return p;
  }

  function ownTile(x,y,owner) {
    if (!inBounds(x,y)) return;
    const t = map[idx(x,y)];
    if (t.type!==TILE_TYPE.MOUNTAIN) t.owner = owner;
  }

  function placeBuilding(x,y, kind, owner) {
    const t = map[idx(x,y)];
    t.type = TILE_TYPE.BUILDING;
    t.building = { kind, owner };
  }

  // 单位
  function spawnUnit(kind, x, y, owner) {
    const u = {
      kind, // 'farmer' | 'soldier'
      x: x*TILE, y: y*TILE,
      dir: choice(DIRS),
      owner,
      turnCooldown: 0,
      lastTileX: Math.floor(x),
      lastTileY: Math.floor(y),
    };
    units.push(u);
  }

  // ====== 初始化 ======
  function reset() {
    generateMap();
    players.length = 0; units.length = 0;
    // 布置 3 个势力
    players.push(createPlayer(0, 3, 3));
    players.push(createPlayer(1, W-4, 3));
    players.push(createPlayer(2, 4, H-4));
    // AI 起始少量资源，便于观察
    players[1].gold = 10; players[1].wood = 15;
    players[2].gold = 5; players[2].wood = 10;
    running = false; selected = {x:-1,y:-1};
  }

  // ====== 碰撞检测：单位之间 ======
  function checkUnitCollision(u, nx, ny) {
    for (const other of units) {
      if (other === u) continue;
      if (dist(nx, ny, other.x, other.y) < 10) { // 碰撞半径
        return true;
      }
    }
    return false;
  }

  // ====== 逻辑：单位移动与交互 ======
  function stepUnits() {
    for (const u of units) {
      // 转向冷却递减
      if (u.turnCooldown > 0) {
        u.turnCooldown--;
      }

      let nx = u.x + Math.cos(u.dir)*SPEED;
      let ny = u.y + Math.sin(u.dir)*SPEED;
      
      // 拟合到格坐标
      const tx = Math.floor(nx / TILE);
      const ty = Math.floor(ny / TILE);
      const currentTileX = Math.floor(u.x / TILE);
      const currentTileY = Math.floor(u.y / TILE);

      let needTurn = false;

      // 越界检查
      if (!inBounds(tx,ty)) { 
        needTurn = true;
      } else {
        const t = map[idx(tx,ty)];
        
        // 撞山/建筑检查
        if (t.type===TILE_TYPE.MOUNTAIN || 
           (t.type===TILE_TYPE.BUILDING && t.building)) {
          needTurn = true;
        }
        // 单位碰撞检查
        else if (checkUnitCollision(u, nx, ny)) {
          needTurn = true;
        }
        // 进入新格子时的交互
        else if (tx !== currentTileX || ty !== currentTileY) {
          if (u.kind==='farmer') {
            // 伐木
            if (t.type===TILE_TYPE.TREE) {
              t.type = TILE_TYPE.EMPTY;
              players[u.owner].wood += 1;
              needTurn = true;
            } 
            // 探索无主地
            else if (t.owner === OWNERS.NONE && t.type === TILE_TYPE.EMPTY) {
              t.owner = u.owner;
              players[u.owner].gold += 1;
            } 
            // 遇到他人领地 - 尝试绕行而非直接转向
            else if (t.owner !== u.owner) {
              // 只有在冷却结束时才转向，否则继续前进（可能会被其他检测拦住）
              if (u.turnCooldown === 0) {
                needTurn = true;
              }
            }
          } else if (u.kind==='soldier') {
            // 占领他人领地
            if (t.owner !== OWNERS.NONE && t.owner !== u.owner && t.type !== TILE_TYPE.BUILDING) {
              t.owner = u.owner;
              // 占领后继续前进，不转向
            }
          }
        }
      }

      // 需要转向时设置新方向和冷却
      if (needTurn && u.turnCooldown === 0) {
        // 尝试找一个可行方向
        const possibleDirs = DIRS.filter(dir => {
          const testX = u.x + Math.cos(dir)*TILE*0.5;
          const testY = u.y + Math.sin(dir)*TILE*0.5;
          const testTx = Math.floor(testX / TILE);
          const testTy = Math.floor(testY / TILE);
          if (!inBounds(testTx, testTy)) return false;
          const testTile = map[idx(testTx, testTy)];
          return testTile.type !== TILE_TYPE.MOUNTAIN && 
                 !(testTile.type === TILE_TYPE.BUILDING && testTile.building);
        });
        
        u.dir = possibleDirs.length > 0 ? choice(possibleDirs) : choice(DIRS);
        u.turnCooldown = TURN_COOLDOWN;
      } else if (!needTurn) {
        // 正常移动
        u.x = nx;
        u.y = ny;
      }

      // 随机转向（增加探索性）
      if (u.turnCooldown === 0 && Math.random() < 0.01) {
        u.dir = choice(DIRS);
        u.turnCooldown = TURN_COOLDOWN;
      }
    }

    // 移除越界单位（安全检查）
    for (let i = units.length - 1; i >= 0; i--) {
      const u = units[i];
      const tx = Math.floor(u.x / TILE);
      const ty = Math.floor(u.y / TILE);
      if (!inBounds(tx, ty)) {
        units.splice(i, 1);
      }
    }
  }

  // ====== 简单 AI：周期性建造 ======
  let aiTimer = 0;
  function aiThink(dt) {
    aiTimer += dt;
    if (aiTimer < 1200) return; // 每 ~1.2s
    aiTimer = 0;

    for (const p of players.filter(p=>p.id!==0 && p.alive)) {
      // 50% 建房，50% 兵营（资源足够时）
      const roll = Math.random();
      if (roll<0.5 && p.gold >= COST.HOUSE_G) {
        if (tryBuildNearOwned(p, BUILD.HOUSE)) {
          p.gold -= COST.HOUSE_G; 
          spawnUnit('farmer', p.town.x+0.5, p.town.y+0.5, p.id);
        }
      } else if (p.wood >= COST.BARRACKS_W) {
        if (tryBuildNearOwned(p, BUILD.BARRACKS)) {
          p.wood -= COST.BARRACKS_W; 
          spawnUnit('soldier', p.town.x+0.5, p.town.y+0.5, p.id);
        }
      }
    }
  }

  function tryBuildNearOwned(p, kind) {
    // 从己方随机地块里找一个空地建造
    const candidates = [];
    for (let y=0;y<H;y++) for (let x=0;x<W;x++) {
      const t = map[idx(x,y)];
      if (t.owner===p.id && t.type===TILE_TYPE.EMPTY) candidates.push({x,y});
    }
    if (!candidates.length) return false;
    const {x,y} = choice(candidates);
    placeBuilding(x,y, kind, p.id);
    return true;
  }

  // ====== 渲染 ======
  function draw() {
    ctx.clearRect(0,0,cv.width,cv.height);
    // 居中
    const offX = (cv.width - W*TILE)/2;
    const offY = (cv.height - H*TILE)/2;
    ctx.save();
    ctx.translate(offX, offY);

    // 地块底色 + 领地着色
    for (let y=0;y<H;y++) {
      for (let x=0;x<W;x++) {
        const t = map[idx(x,y)];
        // 背景棋盘
        ctx.fillStyle = (x+y)%2? '#f3f0fb' : '#eee8ff';
        ctx.fillRect(x*TILE, y*TILE, TILE, TILE);
        // 领地颜色
        if (t.owner!==OWNERS.NONE) {
          ctx.fillStyle = COLORS[t.owner] + '33';
          ctx.fillRect(x*TILE, y*TILE, TILE, TILE);
        }
        // 障碍/树
        if (t.type===TILE_TYPE.MOUNTAIN) {
          ctx.fillStyle = '#c7c7d1';
          ctx.fillRect(x*TILE+2, y*TILE+2, TILE-4, TILE-4);
        } else if (t.type===TILE_TYPE.TREE) {
          ctx.fillStyle = '#7ac943';
          ctx.beginPath();
          ctx.arc(x*TILE+TILE/2, y*TILE+TILE/2, TILE*0.28, 0, Math.PI*2);
          ctx.fill();
        } else if (t.type===TILE_TYPE.BUILDING && t.building) {
          const b = t.building;
          ctx.fillStyle = COLORS[b.owner];
          ctx.fillRect(x*TILE+4, y*TILE+4, TILE-8, TILE-8);
          ctx.fillStyle = '#fff';
          ctx.font = '12px sans-serif';
          ctx.textAlign='center'; ctx.textBaseline='middle';
          ctx.fillText(b.kind===BUILD.TOWN?'T': b.kind===BUILD.HOUSE?'H':'B', x*TILE+TILE/2, y*TILE+TILE/2);
        }
      }
    }

    // 单位
    for (const u of units) {
      ctx.save();
      ctx.translate(u.x, u.y);
      ctx.beginPath();
      ctx.fillStyle = COLORS[u.owner];
      if (u.kind==='farmer') {
        ctx.arc(0,0, 6, 0, Math.PI*2);
        ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillRect(-2,-2,4,4); // 小白点区别
      } else {
        ctx.rotate(u.dir);
        ctx.fillRect(-7,-5, 14,10); // 士兵矩形
        ctx.fillStyle = '#00000022'; ctx.fillRect(0,-2,8,4); // 枪尖
      }
      ctx.restore();
    }

    // 选择框
    if (inBounds(selected.x, selected.y)) {
      ctx.strokeStyle = '#8b5cf6'; ctx.lineWidth = 2;
      ctx.strokeRect(selected.x*TILE+1, selected.y*TILE+1, TILE-2, TILE-2);
    }

    ctx.restore();
  }

  // ====== 交互 ======
  cv.addEventListener('click', (e)=>{
    const r = cv.getBoundingClientRect();
    const gx = Math.floor((e.clientX - r.left - (cv.width - W*TILE)/2) / TILE);
    const gy = Math.floor((e.clientY - r.top  - (cv.height - H*TILE)/2) / TILE);
    if (!inBounds(gx,gy)) return;
    selected = {x:gx, y:gy};

    const t = map[idx(gx,gy)];
    const myId = 0;

    if (bulldozeMode) {
      if (t.type===TILE_TYPE.BUILDING && t.building?.owner===myId && players[0].gold>=COST.BULLDOZE_G) {
        t.type = TILE_TYPE.EMPTY; t.building = null; players[0].gold -= COST.BULLDOZE_G;
      }
      bulldozeMode = false; updateStats(); return;
    }
  });

  document.getElementById('btnBulldoze').onclick = ()=>{ bulldozeMode = true; };

  function tryBuild(kind) {
    const t = map[idx(selected.x, selected.y)];
    if (!t) return false;
    if (t.owner!==0 || t.type!==TILE_TYPE.EMPTY) return false;
    if (kind===BUILD.HOUSE) {
      if (players[0].gold < COST.HOUSE_G) return false;
      players[0].gold -= COST.HOUSE_G; 
      placeBuilding(selected.x, selected.y, BUILD.HOUSE, 0); 
      spawnUnit('farmer', selected.x+0.5, selected.y+0.5, 0); 
      updateStats();
      return true;
    }
    if (kind===BUILD.BARRACKS) {
      if (players[0].wood < COST.BARRACKS_W) return false;
      players[0].wood -= COST.BARRACKS_W; 
      placeBuilding(selected.x, selected.y, BUILD.BARRACKS, 0); 
      spawnUnit('soldier', selected.x+0.5, selected.y+0.5, 0); 
      updateStats();
      return true;
    }
    return false;
  }

  document.getElementById('btnHouse').onclick = ()=>{ tryBuild(BUILD.HOUSE); };
  document.getElementById('btnBarracks').onclick = ()=>{ tryBuild(BUILD.BARRACKS); };

  // 键盘快捷键
  window.addEventListener('keydown', e=>{
    if (e.code==='Space') { running = !running; e.preventDefault(); }
    if (e.key==='h' || e.key==='H') { tryBuild(BUILD.HOUSE); e.preventDefault(); }
    if (e.key==='b' || e.key==='B') { tryBuild(BUILD.BARRACKS); e.preventDefault(); }
    if (e.key==='x' || e.key==='X') { bulldozeMode = true; e.preventDefault(); }
  });

  // 控制按钮
  document.getElementById('btnStart').onclick = ()=> { running = !running; };
  document.getElementById('btnStep').onclick = ()=> { stepUnits(); aiThink(2000); updateStats(); draw(); };
  document.getElementById('btnReset').onclick = ()=> resetAndDraw();

  // ====== HUD ======
  function updateStats() {
    const me = players[0];
    const el = document.getElementById('stats');
    el.innerHTML = `
      <div>我的资源：<b>金币 ${me.gold}</b>｜<b>木头 ${me.wood}</b></div>
      <div class="small">单位数：${units.filter(u=>u.owner===0).length} | 提示：探索无主地 +1 金币；伐木 +1 木头</div>
    `;

    const pl = document.getElementById('players');
    pl.innerHTML = players.map(p=>`
      <div class="playerBadge">
        <span class="dot" style="background:${p.color}"></span> 
        玩家 ${p.id} ${p.alive?'':'💀'} — 金币 ${p.gold}｜木头 ${p.wood}｜单位 ${units.filter(u=>u.owner===p.id).length}
      </div>
    `).join('');
  }

  function resetAndDraw(){ reset(); updateStats(); draw(); }

  // ====== 主循环 ======
  let last = 0;
  function loop(t) {
    requestAnimationFrame(loop);
    if (!last) last = t;
    const dt = t - last; last = t;
    if (running) {
      stepUnits();
      aiThink(dt);
      // 胜负检查：主建筑是否被占领或拆除
      for (const p of players) {
        if (!p.alive) continue;
        const townTile = map[idx(p.town.x, p.town.y)];
        if (!(townTile.type===TILE_TYPE.BUILDING && 
              townTile.building?.kind===BUILD.TOWN && 
              townTile.building.owner===p.id)) {
          p.alive = false;
          console.log(`玩家 ${p.id} 失败！`);
        }
      }
      updateStats();
    }
    draw();
  }

  // ====== 启动 ======
  resetAndDraw();
  requestAnimationFrame(loop);
})();
