/* 大泉水库大坝安全监测平台 · 页面交互与 Cesium 三维视图
 * 依赖：Cesium 1.126（CDN，见 index.html 中的 CESIUM_BASE_URL）
 * 数据：静态示例数据，与 #monitor 表格保持一致；接入后端后只需替换 POINTS 数组。
 */
(function () {
  'use strict';

  /* ========== 工程位置与场景参数 ========== */
  // 沿用原场景的影像参考点。下方轮廓为 Esri 影像估读，单位米，仅用于课程演示。
  var DAM_LON = 118.644266;
  var DAM_LAT = 32.539462;
  var DAM_LINE = [[-76, 647], [8, -127]];
  var DAM_CENTER = [(DAM_LINE[0][0] + DAM_LINE[1][0]) / 2, (DAM_LINE[0][1] + DAM_LINE[1][1]) / 2];
  var DAM_SLOPE = (DAM_LINE[0][0] - DAM_LINE[1][0]) / (DAM_LINE[0][1] - DAM_LINE[1][1]);
  var SHORE = [
    [-93, 450], [-102, 470], [-119, 478], [-144, 531], [-150, 490], [-162, 550],
    [-163, 628], [-234, 691], [-311, 712], [-376, 902], [-383, 988],
    [-431, 968], [-473, 880], [-549, 820], [-626, 852], [-728, 967],
    [-1050, 967], [-925, 776], [-708, 659], [-677, 585], [-695, 524],
    [-781, 477], [-951, 310], [-1017, 280], [-1070, 214], [-1365, 357],
    [-1490, 361], [-1614, 259], [-1508, 201], [-1430, 31], [-1356, 112],
    [-1242, 32], [-1110, 0], [-939, 57], [-923, 7], [-783, 125],
    [-702, 66], [-643, -81], [-608, -145], [-648, -284], [-606, -370],
    [-608, -472], [-439, -378], [-341, -332], [-404, -304], [-367, -216],
    [-288, -168], [-113, -203], [-65, -185], [-34, -112]
  ];
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var damSurface, lakeSurface;
  var currentPhoto = 0;

  var STATUS_COLORS = {
    normal: '#3ef08a',
    attend: '#ffc542',
    warning: '#ff9d4d',
    alarm: '#ff5b6e',
    nodata: '#8fa6bd'
  };

  // e 为横向偏移，u 为沿坝线的偏移，n 为相对高度（米）。
  var POINTS = [
    { id: 'U1', name: '主坝坝基扬压力测点 U1', type: '渗流', seep: '0.38 L/s', level: '25.42 m', time: '2026-12-12 08:00', status: 'normal', text: '正常', e: -8, n: 2, u: -300, dx: -22, dy: -12 },
    { id: 'S2', name: '坝体渗流压力测点 S2', type: '渗流', seep: '0.79 L/s', level: '25.18 m', time: '2026-12-12 08:00', status: 'attend', text: '关注', e: 8, n: 2, u: 120, dx: 18, dy: -10 },
    { id: 'R1', name: '绕坝渗流测点 R1', type: '渗流', seep: '—', level: '—', time: '—', status: 'nodata', text: '暂无数据', e: -6, n: 2, u: 320, dx: -18, dy: -12 },
    { id: 'D1', name: '坝顶 GNSS 位移测点 D1', type: '位移', seep: '不涉及此项', level: '不涉及此项', time: '2026-12-12 08:00', status: 'normal', text: '正常', e: 0, n: 14.4, u: 0, dx: -20, dy: -14 },
    { id: 'W1', name: '库水位计 W1', type: '水位', seep: '不涉及此项', level: '25.57 m', time: '2026-12-12 08:00', status: 'normal', text: '正常', e: -10, n: 10.57, u: 200, dx: 20, dy: -10 },
    { id: 'P1', name: '雨量站 P1', type: '雨量', seep: '—', level: '—', time: '—', status: 'nodata', text: '暂无数据', e: 6, n: 2, u: -160, dx: 20, dy: -10 }
  ];

  var viewer = null;
  var modelMatrix = null;
  var damBoundingSphere = null;
  var entities = {};
  var selectedId = null;
  var startTick = Date.now();

  /* ========== 通用页面交互（不依赖 Cesium） ========== */
  function initPageUI() {
    // 导航高亮：滚动时自动标记当前区块
    var links = Array.prototype.slice.call(document.querySelectorAll('.main-nav a'));
    var sections = links
      .map(function (a) { return document.querySelector(a.getAttribute('href')); })
      .filter(Boolean);
    if ('IntersectionObserver' in window && sections.length) {
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          links.forEach(function (a) {
            a.classList.toggle('active', a.getAttribute('href') === '#' + entry.target.id);
          });
        });
      }, { rootMargin: '-80px 0px -70% 0px' });
      sections.forEach(function (s) { observer.observe(s); });
    }

    // 顶部大屏时钟与日期
    var clockEl = document.getElementById('clock');
    var dateEl = document.getElementById('today-date');
    function tickClock() {
      var now = new Date();
      var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
      if (clockEl) clockEl.textContent = pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
      if (dateEl) {
        dateEl.textContent = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) +
          ' 星期' + '日一二三四五六'[now.getDay()];
      }
    }
    tickClock();
    window.setInterval(tickClock, 1000);

    // 回到顶部
    var topBtn = document.getElementById('back-to-top');
    if (topBtn) {
      window.addEventListener('scroll', function () {
        topBtn.classList.toggle('show', window.scrollY > 400);
      }, { passive: true });
      topBtn.addEventListener('click', function () {
        window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
      });
    }

    // 表格行：悬停高亮三维视图中的测点；点击定位
    Array.prototype.slice.call(document.querySelectorAll('#monitor tbody tr')).forEach(function (row, i) {
      var point = POINTS[i];
      if (!point) return;
      row.dataset.point = point.id;
      row.classList.add('clickable-row');
      row.addEventListener('mouseenter', function () { setActiveRow(point.id); });
      row.addEventListener('mouseleave', function () { setActiveRow(selectedId); });
      row.addEventListener('click', function () {
        selectPoint(point.id, true);
      });
    });

    buildPointList();
    document.querySelectorAll('.bar-col[data-point]').forEach(function (bar) {
      bar.title = '定位测点 ' + bar.dataset.point;
      bar.addEventListener('click', function () { selectPoint(bar.dataset.point, true); });
    });
    bindPlaces();
  }

  function buildPointList() {
    var list = document.getElementById('point-list');
    if (!list) return;
    list.innerHTML = POINTS.map(function (p) {
      return '<button class="point-item" data-point="' + p.id + '">' +
        '<span class="point-dot" style="background:' + STATUS_COLORS[p.status] + '"></span>' +
        '<span class="point-name">' + p.name + '</span>' +
        '<span class="point-value">' + p.text + '</span></button>';
    }).join('');
    Array.prototype.slice.call(list.querySelectorAll('.point-item')).forEach(function (btn) {
      btn.addEventListener('click', function () { selectPoint(btn.dataset.point, true); });
    });
  }

  function setActiveRow(id) {
    Array.prototype.slice.call(document.querySelectorAll('#monitor tbody tr')).forEach(function (row) {
      row.classList.toggle('active-row', row.dataset.point === id);
    });
    Array.prototype.slice.call(document.querySelectorAll('.point-item, .bar-col[data-point]')).forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.point === id);
    });
    Object.keys(entities).forEach(function (key) {
      entities[key].point.outlineWidth = key === id ? 4 : 2;
      entities[key].point.outlineColor = key === id ? Cesium.Color.CYAN : Cesium.Color.WHITE;
    });
  }

  function selectPoint(id, fly) {
    selectedId = id;
    var p = POINTS.filter(function (item) { return item.id === id; })[0];
    if (!p) return;
    setActiveRow(id);
    var card = document.getElementById('point-detail');
    card.innerHTML = '<strong>' + p.name + '</strong>' +
        '<div class="detail-grid"><span>监测类型</span><b>' + p.type + '</b>' +
        '<span>渗流量</span><b>' + p.seep + '</b>' +
        '<span>水位</span><b>' + p.level + '</b>' +
        '<span>更新时间</span><b>' + p.time + '</b>' +
        '<span>状态</span><b style="color:' + STATUS_COLORS[p.status] + '">' + p.text + '</b></div>';
    $('#map-reading').innerHTML = card.innerHTML;
    showCard('reading');
    if (fly && viewer && entities[id]) {
      viewer.camera.flyToBoundingSphere(
        new Cesium.BoundingSphere(entities[id].position.getValue(Cesium.JulianDate.now()), 130),
        { offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(-25), Cesium.Math.toRadians(-25), 320), duration: reducedMotion.matches ? 0 : 1.2 }
      );
    }
  }

  function animateChange(element) {
    if (!reducedMotion.matches && element.animate) {
      element.animate([{ opacity: 0.4, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], 230);
    }
  }

  function showCard(kind) {
    var dam = kind === 'dam';
    $('#dam-pin').setAttribute('aria-expanded', String(dam));
    $('#dam-info').hidden = !dam;
    $('#map-reading').hidden = kind !== 'reading';
    $('#map-card').hidden = !kind;
    if (kind) {
      animateChange($('#map-card'));
      // 窄屏下详情位于地图下方，确保从图表和数据表进入时也能看到选中的位置。
      var stage = $('#map-stage');
      var bounds = stage.getBoundingClientRect();
      if (bounds.top < 0 || bounds.bottom > window.innerHeight) {
        stage.scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'end' });
      }
    }
    if (kind !== 'reading') {
      selectedId = null;
      setActiveRow(null);
      $('#point-detail').textContent = '点击测点或下方数据表行查看详细读数。';
    }
    if (damSurface) damSurface.polygon.material = Cesium.Color.fromCssColorString('#ffc04e').withAlpha(dam ? .62 : .28);
  }

  function changePhoto(index) {
    var photos = document.querySelectorAll('.photo-preview img');
    currentPhoto = (index + photos.length) % photos.length;
    var source = photos[currentPhoto];
    var photo = $('#gallery-photo');
    photo.src = source.src;
    photo.alt = source.alt;
    $('#gallery-caption').textContent = source.closest('.dam-fig').querySelector('.cap').textContent.replace(/^图\d+：/, '');
    $('#gallery-count').textContent = (currentPhoto + 1) + ' / ' + photos.length;
    animateChange(photo);
  }

  function openGallery(index) {
    changePhoto(index);
    $('#gallery').showModal();
  }

  function bindPlaces() {
    var gallery = $('#gallery');
    $('#dam-pin').onclick = function () { showCard(this.getAttribute('aria-expanded') === 'true' ? null : 'dam'); };
    $('#lake-pin').onclick = function () { openGallery(0); };
    $('#map-card .close').onclick = function () { showCard(null); };
    document.querySelectorAll('.photo-preview').forEach(function (button, index) {
      button.onclick = function () { openGallery(index); };
    });
    $('#gallery .close').onclick = function () { gallery.close(); };
    gallery.onclick = function (event) { if (event.target === gallery) gallery.close(); };
    $('.gallery-controls button:first-child').onclick = function () { changePhoto(currentPhoto - 1); };
    $('.gallery-controls button:last-child').onclick = function () { changePhoto(currentPhoto + 1); };
    document.addEventListener('keydown', function (event) {
      if (gallery.open) {
        if (event.key === 'ArrowLeft') changePhoto(currentPhoto - 1);
        if (event.key === 'ArrowRight') changePhoto(currentPhoto + 1);
      } else if (event.key === 'Escape') showCard(null);
    });
  }

  /* ========== Cesium 三维场景 ========== */
  function setStatus(text, isError) {
    var el = document.getElementById('scene-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('error', !!isError);
    var loading = document.getElementById('scene-loading');
    if (loading) loading.style.display = isError ? 'none' : '';
  }

  function initCesium() {
    if (!window.Cesium) {
      setStatus('三维场景加载失败：无法访问 Cesium CDN。请连接网络后刷新，或使用本地 HTTP 服务打开本页。', true);
      return;
    }
    var container = document.getElementById('cesiumContainer');
    if (!container) return;

    try {
      viewer = new Cesium.Viewer(container, {
        animation: false,
        timeline: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        fullscreenButton: false,
        infoBox: false,
        selectionIndicator: false,
        shouldAnimate: true,
        baseLayer: new Cesium.ImageryLayer(new Cesium.UrlTemplateImageryProvider({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          maximumLevel: 18,
          credit: new Cesium.Credit('影像 © Esri')
        })),
        terrainProvider: new Cesium.EllipsoidTerrainProvider()
      });
    } catch (e) {
      setStatus('三维场景初始化失败：' + e.message, true);
      return;
    }

    window.__damViewer = viewer; // 便于在控制台调试相机与图层

    viewer.scene.globe.depthTestAgainstTerrain = false;
    viewer.scene.globe.enableLighting = false;
    viewer.scene.fog.enabled = false;
    viewer.scene.screenSpaceCameraController.minimumZoomDistance = 40;
    viewer.scene.highDynamicRange = false;

    var origin = Cesium.Cartesian3.fromDegrees(DAM_LON, DAM_LAT);
    modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
    damBoundingSphere = new Cesium.BoundingSphere(toWorld(DAM_CENTER[0], DAM_CENTER[1]), 410);
    addPlaces();
    addScanRings();
    addMonitorPoints();
    bindToolbar();
    bindPickHandler();
    flyHome(0);
    $('#map-stage').classList.add('ready');
    setStatus('南京市六合区竹镇镇 · Esri 卫星影像 · 坝线、湖岸与测点位置仅供教学演示');
    $('#scene-loading').style.display = 'none';

    // 左下角去掉 Cesium 默认 logo 的遮挡感（保留版权信息）
    var credit = document.querySelector('.cesium-widget-credits');
    if (credit) credit.style.fontSize = '10px';
  }

  function toWorld(east, north, height) {
    var local = new Cesium.Cartesian3(east, north, height || 0);
    return Cesium.Matrix4.multiplyByPoint(modelMatrix, local, new Cesium.Cartesian3());
  }

  function addPlaces() {
    // 与卫星影像贴合，点击整个坝带或湖面都可触发。留出坝坡的宽度方便触摸。
    var north = DAM_LINE[0], south = DAM_LINE[1];
    var outline = [[north[0]-15, north[1]], [north[0]+22, north[1]],
      [south[0]+38, south[1]], [south[0]-35, south[1]]];
    function surface(id, name, vertices, color, opacity) {
      return viewer.entities.add({
        id: id, name: name,
        polygon: {
          hierarchy: vertices.map(function (v) { return toWorld(v[0], v[1]); }),
          material: Cesium.Color.fromCssColorString(color).withAlpha(opacity),
          height: 0.5
        }
      });
    }
    lakeSurface = surface('lake', '大泉湖', SHORE, '#13bada', .22);
    damSurface = surface('dam', '大泉水库主坝', outline, '#ffc04e', .28);
    viewer.entities.add({
      id: 'dam-line',
      polyline: {
        positions: DAM_LINE.map(function (v) { return toWorld(v[0], v[1], 1); }),
        width: 5, material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: .3, color: Cesium.Color.fromCssColorString('#ffd584').withAlpha(.75)
        })
      }
    });
    // 锚点跟随相机投影，标记偏离视野后隐藏，避免固定覆盖测点。
    var pins = [
      { el: $('#dam-pin'), position: toWorld(-26, 180, 2), dx: 39, dy: 0 },
      { el: $('#lake-pin'), position: toWorld(-490, 395, 2), dx: 0, dy: -25 }
    ];
    viewer.scene.postRender.addEventListener(function () {
      var scene = viewer.scene;
      pins.forEach(function (pin) {
        var xy = Cesium.SceneTransforms.worldToWindowCoordinates(scene, pin.position);
        var visible = xy && xy.x > 0 && xy.y > 0 && xy.x < scene.canvas.clientWidth &&
          xy.y < scene.canvas.clientHeight && viewer.camera.positionCartographic.height < 5000;
        pin.el.hidden = !visible || (pin.el.id === 'lake-pin' && !lakeSurface.show);
        if (pin.el.hidden) return;
        var width = pin.el.offsetWidth;
        var flip = pin.dx && xy.x + pin.dx + width + 6 > scene.canvas.clientWidth;
        pin.el.classList.toggle('flip', !!flip);
        var left = Math.round(xy.x + (flip ? -1 : 1) * (pin.dx ? pin.dx + width / 2 : 0));
        var top = Math.round(xy.y + pin.dy - (pin.dy ? pin.el.offsetHeight / 2 : 0));
        pin.el.style.visibility = left < width / 2 || left + width / 2 > scene.canvas.clientWidth ||
          top < 18 || top > scene.canvas.clientHeight - 22 ? 'hidden' : '';
        pin.el.style.left = left + 'px';
        pin.el.style.top = top + 'px';
      });
    });
  }

  function addScanRings() {
    for (var i = 0; i < 2; i++) {
      (function (phase) {
        viewer.entities.add({
          name: '坝址扫描圈',
          polyline: {
            positions: new Cesium.CallbackProperty(function () {
              var radius = 35 + ((Date.now() - startTick) / 1800 + phase) % 1 * 260;
              var ring = [];
              for (var k = 0; k <= 48; k++) {
                var angle = Math.PI * 2 * k / 48;
                ring.push(toWorld(DAM_CENTER[0] + Math.cos(angle) * radius, DAM_CENTER[1] + Math.sin(angle) * radius, 1.2));
              }
              return ring;
            }, false),
            width: 2,
            material: new Cesium.ColorMaterialProperty(new Cesium.CallbackProperty(function () {
              var t = ((Date.now() - startTick) / 1800 + phase) % 1;
              return Cesium.Color.fromCssColorString('#7fd4ff').withAlpha(0.8 * (1 - t));
            }, false)),
            clampToGround: false
          }
        });
      })(i * 0.5);
    }
  }

  function addMonitorPoints() {
    POINTS.forEach(function (p) {
      var color = Cesium.Color.fromCssColorString(STATUS_COLORS[p.status]);
      var animate = p.status === 'attend' && !reducedMotion.matches;
      var entity = viewer.entities.add({
        name: p.name,
        position: toWorld(DAM_CENTER[0] + p.e + DAM_SLOPE * p.u, DAM_CENTER[1] + p.u, p.n),
        point: {
          pixelSize: animate ? new Cesium.CallbackProperty(function () {
            return 11 + 4 * Math.sin((Date.now() - startTick) / 350);
          }, false) : 12,
          color: color.withAlpha(0.95),
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY
        },
        label: {
          text: p.id,
          font: 'bold 12px Microsoft YaHei, sans-serif',
          fillColor: Cesium.Color.fromCssColorString('#eaf7ff'),
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#062a52').withAlpha(0.88),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(p.dx || 0, p.dy || -12),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 6000)
        }
      });
      entity.damPointId = p.id;
      entities[p.id] = entity;
    });
  }

  function bindPickHandler() {
    var scene = viewer.scene;
    var handler = viewer.screenSpaceEventHandler;
    // 复用 Viewer 的点击处理器，避免 Cesium 默认选中和双击跟踪抢走交互。
    handler.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    function targetAt(position) {
      // 坝线和扫描圈可能覆盖圆点，按屏幕距离优先命中可见测点。
      var nearest, distance = 11;
      POINTS.forEach(function (p) {
        var point = entities[p.id];
        if (!point.show) return;
        var xy = Cesium.SceneTransforms.worldToWindowCoordinates(scene, point.position.getValue(viewer.clock.currentTime));
        if (!xy) return;
        var d = Cesium.Cartesian2.distance(xy, position);
        if (d < distance) { distance = d; nearest = point; }
      });
      if (nearest) return nearest;
      var hit = scene.pick(position);
      if (!hit || !hit.id) return;
      if (hit.id.name === '坝址扫描圈') {
        hit = scene.drillPick(position, 4).find(function (item) {
          return item.id && item.id.name !== '坝址扫描圈';
        });
      }
      if (!hit) return;
      if (hit.id.id === 'dam-line') return damSurface;
      return hit.id;
    }
    handler.setInputAction(function (movement) {
      var entity = targetAt(movement.position);
      if (entity && entity.damPointId) selectPoint(entity.damPointId, false);
      else if (entity === damSurface) showCard('dam');
      else if (entity === lakeSurface) openGallery(0);
      else showCard(null);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    var lastHover = 0;
    function hover(entity) {
      scene.canvas.style.cursor = entity ? 'pointer' : '';
      $('#lake-pin').classList.toggle('hot', entity === lakeSurface);
      $('#dam-pin').classList.toggle('hot', entity === damSurface);
      setActiveRow(entity && entity.damPointId || selectedId);
    }
    handler.setInputAction(function (movement) {
      if (performance.now() - lastHover < 65) return;
      lastHover = performance.now();
      hover(targetAt(movement.endPosition));
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    scene.canvas.addEventListener('pointerleave', function () { hover(null); });
  }

  function bindToolbar() {
    var home = document.getElementById('btn-home');
    var dam = document.getElementById('btn-dam');
    var top = document.getElementById('btn-top');
    home.addEventListener('click', function () { showCard(null); flyHome(); });
    if (dam) dam.addEventListener('click', function () {
      showCard('dam');
      viewer.camera.flyToBoundingSphere(damBoundingSphere, {
        offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(320), Cesium.Math.toRadians(-24), 900),
        duration: reducedMotion.matches ? 0 : 1.5
      });
    });
    if (top) top.addEventListener('click', function () {
      showCard(null);
      viewer.camera.flyToBoundingSphere(damBoundingSphere, {
        offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-89), 1400),
        duration: reducedMotion.matches ? 0 : 1.5
      });
    });

    bindLayer('layer-points', function (show) {
      Object.keys(entities).forEach(function (id) { entities[id].show = show; });
    });
    bindLayer('layer-water', function (show) {
      lakeSurface.show = show;
    });
    if (reducedMotion.matches) $('#layer-scan').checked = false;
    bindLayer('layer-scan', function (show) {
      viewer.entities.values.forEach(function (e) {
        if (e.name === '坝址扫描圈') e.show = show;
      });
    });
  }

  function bindLayer(inputId, callback) {
    var input = document.getElementById(inputId);
    if (!input) return;
    input.addEventListener('change', function () { callback(input.checked); });
    callback(input.checked);
  }

  function flyHome(duration) {
    var aspect = viewer.scene.canvas.clientWidth / viewer.scene.canvas.clientHeight;
    var center = toWorld(aspect < 1 ? -300 : -245, 220);
    viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(center, 520), {
      offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-59), 1080 * Math.max(1, aspect / 1.22)),
      duration: reducedMotion.matches || duration === 0 ? 0 : 1.5
    });
  }

  function $(selector) { return document.querySelector(selector); }

  // 相册、图表与介绍卡不必等待 CDN。无 WebGL 时保留静态照片与两个入口。
  initPageUI();
  var script = document.createElement('script');
  script.src = window.CESIUM_BASE_URL + 'Cesium.js';
  script.onload = initCesium;
  script.onerror = function () { setStatus('三维地图暂不可用，可点击上方按钮查看主坝介绍和大泉湖照片。', true); };
  document.head.appendChild(script);
})();
