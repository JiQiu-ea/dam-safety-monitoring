/* 大绩水库大坝安全监测平台 · 页面交互与 Cesium 三维视图
 * 依赖：Cesium 1.126（CDN，见 index.html 中的 CESIUM_BASE_URL）
 * 数据：静态示例数据，与 #monitor 表格保持一致；接入后端后只需替换 POINTS 数组。
 */
(function () {
  'use strict';

  /* ========== 工程位置与模型参数（如需微调坝址，只改这里） ========== */
  // 大绩村（坝址位于中堡镇上游约 5.5 km 的大绩溪峡谷），坐标来自公开地图地名数据
  var DAM_LON = 116.230171;
  var DAM_LAT = 25.196399;
  // 场景使用椭球地形（无需 ion Token），模型以椭球面为基准放置，避免悬空；
  // 真实坝基高程约 462 m、正常蓄水位 503 m，仅用于文字展示与数据表。
  var DAM_BASE_HEIGHT = 0;
  var DAM_REAL_ELEVATION = 462;
  var WATER_LEVEL = 39.26;     // 相对坝基的当前库水位（501.26 - 462），与监测表 W1 一致
  var DAM_HEADING = -35;       // 坝轴线方向（度）：负值逆时针转，-35° 使坝轴线为东北—西南向、上游朝西北

  var STATUS_COLORS = {
    normal: '#1a7f37',
    attend: '#9a6700',
    warning: '#bc4c00',
    alarm: '#cf222e',
    nodata: '#57606a'
  };

  // 测点：e/n/u 为相对坝基中心的东/北/上偏移（米）
  var POINTS = [
    { id: 'U1', name: '主坝坝基扬压力测点 U1', type: '渗流', seep: '0.42 L/s', level: '501.18 m', time: '2026-10-07 08:00', status: 'normal', text: '正常', e: -22, n: -10, u: 7, dx: -22, dy: -12 },
    { id: 'S2', name: '副坝渗流压力测点 S2', type: '渗流', seep: '0.86 L/s', level: '500.94 m', time: '2026-10-07 08:00', status: 'attend', text: '关注', e: 76, n: 14, u: 6, dx: 18, dy: -10 },
    { id: 'R1', name: '绕坝渗流测点 R1', type: '渗流', seep: '—', level: '—', time: '—', status: 'nodata', text: '暂无数据', e: -72, n: 20, u: 6, dx: -18, dy: -12 },
    { id: 'D1', name: '坝顶 GNSS 位移测点 D1', type: '位移', seep: '不涉及此项', level: '不涉及此项', time: '2026-10-07 08:00', status: 'normal', text: '正常', e: 0, n: 0, u: 42, dx: -20, dy: -14 },
    { id: 'W1', name: '库水位计 W1', type: '水位', seep: '不涉及此项', level: '501.26 m', time: '2026-10-07 08:00', status: 'normal', text: '正常', e: 12, n: 32, u: 41, dx: 20, dy: -10 },
    { id: 'P1', name: '雨量站 P1', type: '雨量', seep: '—', level: '—', time: '—', status: 'nodata', text: '暂无数据', e: 48, n: 56, u: 12, dx: 20, dy: -10 }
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

    // 回到顶部
    var topBtn = document.getElementById('back-to-top');
    if (topBtn) {
      window.addEventListener('scroll', function () {
        topBtn.classList.toggle('show', window.scrollY > 400);
      }, { passive: true });
      topBtn.addEventListener('click', function () {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    // 表格行：悬停高亮三维视图中的测点；点击定位
    Array.prototype.slice.call(document.querySelectorAll('#monitor tbody tr')).forEach(function (row, i) {
      var point = POINTS[i];
      if (!point) return;
      row.dataset.point = point.id;
      row.classList.add('clickable-row');
      row.addEventListener('mouseenter', function () { highlightPoint(point.id, false); });
      row.addEventListener('mouseleave', function () { if (selectedId !== point.id) setActiveRow(null); });
      row.addEventListener('click', function () {
        selectPoint(point.id, true);
        var scene = document.getElementById('scene');
        if (scene) scene.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    buildPointList();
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
    Array.prototype.slice.call(document.querySelectorAll('.point-item')).forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.point === id);
    });
  }

  function highlightPoint(id) {
    setActiveRow(id);
  }

  function selectPoint(id, fly) {
    selectedId = id;
    var p = POINTS.filter(function (item) { return item.id === id; })[0];
    if (!p) return;
    setActiveRow(id);
    var card = document.getElementById('point-detail');
    if (card) {
      card.innerHTML = '<strong>' + p.name + '</strong>' +
        '<div class="detail-grid"><span>监测类型</span><b>' + p.type + '</b>' +
        '<span>渗流量</span><b>' + p.seep + '</b>' +
        '<span>水位</span><b>' + p.level + '</b>' +
        '<span>更新时间</span><b>' + p.time + '</b>' +
        '<span>状态</span><b style="color:' + STATUS_COLORS[p.status] + '">' + p.text + '</b></div>';
    }
    if (fly && viewer && entities[id]) {
      viewer.camera.flyToBoundingSphere(
        new Cesium.BoundingSphere(entities[id].position.getValue(Cesium.JulianDate.now()), 130),
        { offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(-25), Cesium.Math.toRadians(-25), 320), duration: 1.4 }
      );
    }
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

    var origin = Cesium.Cartesian3.fromDegrees(DAM_LON, DAM_LAT, DAM_BASE_HEIGHT);
    var enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
    var heading = Cesium.Math.toRadians(DAM_HEADING);
    var rotation = Cesium.Matrix3.fromHeadingPitchRoll(new Cesium.HeadingPitchRoll(heading, 0, 0));
    modelMatrix = Cesium.Matrix4.multiply(enu, Cesium.Matrix4.fromRotationTranslation(rotation), new Cesium.Matrix4());

    // 用模型已知尺寸（约 120 × 80 × 40 m）构造包围球，避免过早读取 Model.boundingSphere
    var damCenter = Cesium.Matrix4.multiplyByPoint(modelMatrix, new Cesium.Cartesian3(0, 20, 0), new Cesium.Cartesian3());
    damBoundingSphere = new Cesium.BoundingSphere(damCenter, 88);

    // 坝体模型：把本地 OBJ 转换后的 glb 放在坝址中心
    // Cesium 1.107+ 使用 fromGltfAsync，返回 Promise<Model>
    Cesium.Model.fromGltfAsync({
      url: 'assets/models/dam.glb',
      modelMatrix: modelMatrix,
      minimumPixelSize: 42,
      maximumScale: 5000,
      shadows: Cesium.ShadowMode.ENABLED
    }).then(function (m) {
      viewer.scene.primitives.add(m);
      m.color = Cesium.Color.WHITE;
      setStatus('模型定位：福建省龙岩市武平县中堡镇大绩村（' + DAM_LON.toFixed(6) + '°E, ' + DAM_LAT.toFixed(6) + '°N）· 坝基高程约 ' + DAM_REAL_ELEVATION + ' m');
      var loading = document.getElementById('scene-loading');
      if (loading) loading.style.display = 'none';
      viewer.camera.flyToBoundingSphere(damBoundingSphere, {
        offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-32), 900),
        duration: 0
      });
    }).catch(function (error) {
      console.error(error);
      setStatus('坝体模型加载失败：assets/models/dam.glb（请通过 HTTP 服务访问页面）。' + (error && error.message ? error.message : ''), true);
    });

    addWaterSurface();
    addScanRings();
    addMonitorPoints();
    bindToolbar();
    bindPickHandler();

    // 直接定位到坝址，避免模型加载期间停留在全球视图
    setHomeView();

    // 左下角去掉 Cesium 默认 logo 的遮挡感（保留版权信息）
    var credit = document.querySelector('.cesium-widget-credits');
    if (credit) credit.style.fontSize = '10px';
  }

  function toWorld(e, n, u) {
    // glTF 中 y 轴向上、z 轴指向南；Cesium 的 Y_UP_TO_Z_UP 会把它转回 ENU
    var local = new Cesium.Cartesian3(e, u, -n);
    return Cesium.Matrix4.multiplyByPoint(modelMatrix, local, new Cesium.Cartesian3());
  }

  function addWaterSurface() {
    // 以坝体局部坐标定义库区（上游 +N），随 DAM_HEADING 一起旋转
    var corners = [[-62, 42], [62, 42], [150, 520], [-150, 520]];
    var water = viewer.entities.add({
      name: '库区水面（正常蓄水位附近）',
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(corners.map(function (c) {
          return toWorld(c[0], c[1], WATER_LEVEL);
        })),
        material: new Cesium.ColorMaterialProperty(new Cesium.CallbackProperty(function () {
          var alpha = 0.26 + 0.07 * Math.sin((Date.now() - startTick) / 1100);
          return Cesium.Color.fromCssColorString('#2f8fd8').withAlpha(alpha);
        }, false)),
        show: true
      }
    });
    window.__damWater = water;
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
                ring.push(toWorld(Math.cos(angle) * radius, Math.sin(angle) * radius, 0.6));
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
      var animate = p.status !== 'normal';
      var entity = viewer.entities.add({
        name: p.name,
        position: toWorld(p.e, p.n, p.u),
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
          fillColor: Cesium.Color.WHITE,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#0a4d8c').withAlpha(0.88),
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
    var handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction(function (movement) {
      var picked = viewer.scene.pick(movement.position);
      if (Cesium.defined(picked) && picked.id && picked.id.damPointId) {
        selectPoint(picked.id.damPointId, false);
        $('#scene').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  }

  function bindToolbar() {
    var home = document.getElementById('btn-home');
    var dam = document.getElementById('btn-dam');
    var top = document.getElementById('btn-top');
    if (home) home.addEventListener('click', flyHome);
    if (dam) dam.addEventListener('click', function () {
      if (!damBoundingSphere) return flyHome();
      viewer.camera.flyToBoundingSphere(damBoundingSphere, {
        offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(320), Cesium.Math.toRadians(-24), 260),
        duration: 1.5
      });
    });
    if (top) top.addEventListener('click', function () {
      if (!damBoundingSphere) return flyHome();
      viewer.camera.flyToBoundingSphere(damBoundingSphere, {
        offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-89), 520),
        duration: 1.5
      });
    });

    bindLayer('layer-points', function (show) {
      Object.keys(entities).forEach(function (id) { entities[id].show = show; });
    });
    bindLayer('layer-water', function (show) {
      if (window.__damWater) window.__damWater.show = show;
    });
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

  function homeView() {
    return {
      destination: Cesium.Cartesian3.fromDegrees(DAM_LON, DAM_LAT - 0.006, 820),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-32), roll: 0 }
    };
  }

  function setHomeView() {
    if (!viewer) return;
    viewer.camera.setView(homeView());
  }

  function flyHome() {
    if (!viewer) return;
    if (damBoundingSphere) {
      viewer.camera.flyToBoundingSphere(damBoundingSphere, {
        offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-32), 900),
        duration: 1.8
      });
      return;
    }
    var view = homeView();
    view.duration = 1.8;
    viewer.camera.flyTo(view);
  }

  function $(selector) { return document.querySelector(selector); }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { initPageUI(); initCesium(); });
  } else {
    initPageUI();
    initCesium();
  }
})();
