import Phaser from 'phaser';
import { MAP_HEIGHT, MAP_WIDTH, PROVINCES } from '../data/nations';
import { PALETTE } from '../theme';
import { PORTS_BY_PROVINCE, RESOURCES_BY_PROVINCE, SETTLEMENTS_BY_PROVINCE } from '../data/settlements';
import type { GameState, NationId } from '../types';

export interface MapSceneCallbacks {
  onProvinceClick: (provinceId: string) => void;
  onProvinceHover: (provinceId: string | null) => void;
}

export interface MapSceneConfig {
  getState: () => GameState;
  callbacks: MapSceneCallbacks;
}

interface ProvinceRender {
  id: string;
  graphics: Phaser.GameObjects.Graphics;
  fill: number;
}

interface GeographicProvinceRender { provinceId: string; graphics: Phaser.GameObjects.Graphics; points: { x: number; y: number }[]; borderColor: number; }

const WORLD_BOUNDS = { x: 0, y: 0, width: MAP_WIDTH, height: MAP_HEIGHT };
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3.0;

const GEO_ANCHORS: Array<{ id: string; lon: number; lat: number }> = [
  { id: 'dienlac', lon: 106.55, lat: 22.35 }, { id: 'qinhou', lon: 107.95, lat: 21.45 },
  { id: 'cao_bang', lon: 106.25, lat: 22.65 }, { id: 'thanglong', lon: 105.85, lat: 21.03 },
  { id: 'thainguyen', lon: 105.85, lat: 21.6 }, { id: 'thanhhoa', lon: 105.5, lat: 19.8 },
  { id: 'hue', lon: 107.6, lat: 16.47 }, { id: 'quangnam', lon: 108.2, lat: 15.9 },
  { id: 'ai_lao', lon: 103.8, lat: 18.4 }, { id: 'vijaya', lon: 109.2, lat: 13.8 },
  { id: 'kauthara', lon: 109.15, lat: 12.25 }, { id: 'panduranga', lon: 108.95, lat: 11.0 },
  { id: 'angkor', lon: 103.86, lat: 13.36 }, { id: 'tonle_sap', lon: 104.0, lat: 12.9 },
  { id: 'mekong_delta', lon: 105.8, lat: 10.0 }, { id: 'luangprabang', lon: 102.13, lat: 19.88 },
  { id: 'vientiane', lon: 102.63, lat: 17.97 }, { id: 'lanxang_highlands', lon: 103.3, lat: 20.5 },
  { id: 'yunnan', lon: 102.7, lat: 25.0 }, { id: 'guizhou', lon: 106.7, lat: 26.6 },
  { id: 'beijing', lon: 116.4, lat: 39.9 },
];
const GEO_EXTENT = { minX: 10797990.6069, maxX: 12523442.7142, minY: 781182.2142, maxY: 3186080.2334 };
const projectGeoPoint = (longitude: number, latitude: number) => {
  const x = longitude * 20037508.342789244 / 180;
  const safeLatitude = Phaser.Math.Clamp(latitude, -85, 85);
  const y = Math.log(Math.tan((90 + safeLatitude) * Math.PI / 360)) / (Math.PI / 180) * 20037508.342789244 / 180;
  return { x: ((x - GEO_EXTENT.minX) / (GEO_EXTENT.maxX - GEO_EXTENT.minX)) * MAP_WIDTH, y: ((GEO_EXTENT.maxY - y) / (GEO_EXTENT.maxY - GEO_EXTENT.minY)) * MAP_HEIGHT };
};

export class StrategicMapScene extends Phaser.Scene {
  private cfg!: MapSceneConfig;
  private mapReady = false;
  private worldContainer!: Phaser.GameObjects.Container;
  private provinceRenders: ProvinceRender[] = [];
  private geographicProvinceRenders: GeographicProvinceRender[] = [];
  private geographicHitZones: Phaser.GameObjects.Zone[] = [];
  private provinceShapes: Record<string, Phaser.GameObjects.Zone> = {};
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private labelPool: Phaser.GameObjects.Text[] = [];
  private administrativeEraLabelPool: Phaser.GameObjects.Text[] = [];
  private displayedYear = 1428;
  private geographicMapReady = false;
  private detailPool: { label: Phaser.GameObjects.Text; minZoom: number }[] = [];
  private settlementIconPool: Phaser.GameObjects.Text[] = [];
  private portIconPool: Phaser.GameObjects.Text[] = [];
  private resourceIconPool: Phaser.GameObjects.Text[] = [];
  private paperTextureKey = 'parchment';
  private terrainBaseImage: Phaser.GameObjects.Image | null = null;
  private readonly terrainBaseKey = 'indochina-terrain-base';
  private borderGraphics: Phaser.GameObjects.Graphics | null = null;
  private adminBoundaryGraphics: Phaser.GameObjects.Graphics | null = null;
  private terrainContainer: Phaser.GameObjects.Container | null = null;
  private cameraInitialized = false;
  private minimapContainer: Phaser.GameObjects.Container | null = null;
  private minimapViewport: Phaser.GameObjects.Graphics | null = null;
  private dragState = { active: false, dragged: false, startX: 0, startY: 0, x: 0, y: 0 };
  private pendingProvinceClick: string | null = null;
  private layers: { labels: boolean; borders: boolean; terrain: boolean; settlements: boolean; resources: boolean; ports: boolean } = { labels: true, borders: true, terrain: true, settlements: true, resources: true, ports: true };
  private overlay: 'nation' | 'terrain' | 'order' = 'nation';

  constructor() {
    super('StrategicMap');
  }

  /** Configure this exact Scene instance before Phaser boots it. */
  configure(cfg: MapSceneConfig): void {
    if (!cfg || typeof cfg.getState !== 'function' || !cfg.callbacks
      || typeof cfg.callbacks.onProvinceClick !== 'function'
      || typeof cfg.callbacks.onProvinceHover !== 'function') {
      throw new Error('StrategicMapScene.configure cần getState và đủ hai callback bản đồ.');
    }
    this.cfg = cfg;
  }

  init(cfg?: MapSceneConfig): void {
    // Phaser passes scene-start data to init(); support it, but never borrow a
    // module-global config from another mounted game instance.
    if (cfg) this.configure(cfg);
    if (!this.cfg || typeof this.cfg.getState !== 'function' || !this.cfg.callbacks) {
      throw new Error('StrategicMapScene chưa được configure trước khi Phaser khởi tạo. Hãy gọi scene.configure(...) trước new Phaser.Game(...).');
    }
    this.mapReady = false;
    this.cameraInitialized = false;
    this.provinceRenders = [];
    this.geographicProvinceRenders = [];
    this.geographicHitZones = [];
    this.provinceShapes = {};
    this.selectedId = null;
    this.hoveredId = null;
    this.labelPool = [];
    this.administrativeEraLabelPool = [];
    this.displayedYear = this.cfg.getState().currentYear;
    this.geographicMapReady = false;
    this.detailPool = [];
    this.settlementIconPool = [];
    this.portIconPool = [];
    this.resourceIconPool = [];
    this.adminBoundaryGraphics = null;
    this.terrainBaseImage = null;
    this.minimapContainer = null;
    this.minimapViewport = null;
  }

  preload(): void {
    this.makeParchmentTexture();
    // Load the campaign board from Vite's public directory. Report failures explicitly
    // instead of silently leaving the player with only the legacy vector polygons.
    this.load.image(this.terrainBaseKey, '/assets/maps/dai-viet-1428.webp');
    this.load.on('loaderror', (file: Phaser.Loader.File) => {
      if (file.key === this.terrainBaseKey) {
        console.error('[StrategicMap] Không tải được ảnh bản đồ chính:', file.src);
      }
    });
  }

  private makeParchmentTexture(): void {
    if (this.textures.exists(this.paperTextureKey)) return;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#e6d8b5';
    ctx.fillRect(0, 0, size, size);

    // Fibre speckles for a hand-made paper feel.
    for (let i = 0; i < 1400; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const a = Math.random() * 0.06;
      ctx.fillStyle = Math.random() > 0.5 ? `rgba(120,90,50,${a})` : `rgba(255,255,255,${a})`;
      ctx.fillRect(x, y, Math.random() * 2 + 1, Math.random() * 2 + 1);
    }
    // A few darker blotches.
    for (let i = 0; i < 30; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const r = Math.random() * 18 + 4;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(140,110,70,0.05)');
      g.addColorStop(1, 'rgba(140,110,70,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    this.textures.addCanvas(this.paperTextureKey, canvas);
  }

  create(): void {
    const world = this.add.container(0, 0);
    this.worldContainer = world;
    this.displayedYear = this.cfg.getState().currentYear;

    // The supplied Đại Việt 1428 map image is the actual campaign board background.
    if (this.textures.exists(this.terrainBaseKey)) {
      this.terrainBaseImage = this.add.image(0, 0, this.terrainBaseKey).setOrigin(0);
      this.terrainBaseImage.setDisplaySize(MAP_WIDTH, MAP_HEIGHT);
      this.terrainBaseImage.setDepth(-100);
      this.terrainBaseImage.setVisible(true);
      world.add(this.terrainBaseImage);
    } else {
      console.error('[StrategicMap] Thiếu texture bản đồ chính; đang hiển thị nền dự phòng. Kiểm tra public/assets/maps/dai-viet-1428.webp');
      const fallback = this.add.image(0, 0, this.paperTextureKey).setOrigin(0).setDisplaySize(MAP_WIDTH, MAP_HEIGHT);
      fallback.setDepth(-100);
      world.add(fallback);
    }


    this.terrainContainer = this.add.container(0, 0);
    this.terrainContainer.setDepth(1);
    world.add(this.terrainContainer);

    // Province polygons
    for (const province of PROVINCES) {
      const g = this.add.graphics();
      world.add(g);
      this.provinceRenders.push({ id: province.id, graphics: g, fill: 0xffffff });

      // Use an invisible Zone with a polygon hit area. Polygon points are local
      // to the hit area, avoiding the world-coordinate offset of add.polygon().
      const minX = Math.min(...province.polygon.map((p) => p.x));
      const maxX = Math.max(...province.polygon.map((p) => p.x));
      const minY = Math.min(...province.polygon.map((p) => p.y));
      const maxY = Math.max(...province.polygon.map((p) => p.y));
      const width = Math.max(1, maxX - minX);
      const height = Math.max(1, maxY - minY);
      const hitArea = new Phaser.Geom.Polygon(
        province.polygon.map((p) => new Phaser.Geom.Point(p.x - minX, p.y - minY))
      );
      const shape = this.add
        .zone(minX, minY, width, height)
        .setOrigin(0)
        .setInteractive(hitArea, Phaser.Geom.Polygon.Contains);
      if (shape.input) shape.input.cursor = 'pointer';
      shape.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        if (pointer.leftButtonDown()) this.pendingProvinceClick = province.id;
      });
      shape.on('pointerover', () => {
        this.hoveredId = province.id;
        this.cfg.callbacks.onProvinceHover(province.id);
        this.redrawProvinces();
      });
      shape.on('pointerout', () => {
        if (this.hoveredId === province.id) this.hoveredId = null;
        this.cfg.callbacks.onProvinceHover(null);
        this.redrawProvinces();
      });
      world.add(shape);
      this.provinceShapes[province.id] = shape;
    }


    // Labels + borders drawn last so they sit on top
    this.addProvinceLabels(world);
    this.addSettlementLabels(world);
    this.drawSettlementResourceIcons(world);
    this.drawSettlementAndArmyMarkers(world);
    this.drawBorders(world);

    // Render the geographic reference layers on the main campaign map.
    // Keep physical geography in its own container so the terrain toggle works
    // without hiding the base map artwork or province ownership overlays.
    this.drawHistoricalPhysicalFeatures(this.terrainContainer!);
    this.drawRealmLabels(world);
    this.drawCompassRose(world);
    this.geographicMapReady = true;
    this.drawAdministrativeEraLabels(world);

    this.setupCamera();
    this.createMinimap();
    this.mapReady = true;
    this.redrawProvinces();
    this.setLayers(this.layers);

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.rightButtonDown()) this.cfg.callbacks.onProvinceHover(null);
    });
  }

  /** Modern reference markers requested for the maritime map; they are not claims about 15th-century administrative borders. */

  private drawSettlementAndArmyMarkers(world: Phaser.GameObjects.Container): void {
    const state = this.cfg.getState();
    for (const province of PROVINCES) {
      const anchor = GEO_ANCHORS.find((item) => item.id === province.id);
      if (!anchor) continue;
      const projected = projectGeoPoint(anchor.lon, anchor.lat);
      const x = projected.x;
      const y = projected.y - 18;
      const size = province.isCapital ? 12 : province.fortLevel >= 2 ? 9 : 7;
      const population = state.provinceEconomy?.[province.id]?.population ?? 0;
      if (population > 0) {
        const popLabel = this.add.text(x, y + size + 15, Math.round(population).toLocaleString('vi-VN') + 'k dân', {
          fontFamily: 'Arial, Tahoma, sans-serif', fontSize: '9px', color: '#3d4a2c',
          backgroundColor: '#f4ead3', padding: { x: 2, y: 1 },
        }).setOrigin(0.5).setResolution(2);
        popLabel.setDepth(5);
        popLabel.setDepth(7);
        popLabel.setVisible(false);
        this.detailPool.push({ label: popLabel, minZoom: 0.72 });
        world.add(popLabel);
      }
      const army = state.provinceArmies[province.id] ?? 0;
      if (army > 0.1) {
        const amount = army >= 1000 ? (army / 1000).toFixed(0) + 'k' : army.toFixed(1) + 'k';
        const troop = this.add.text(x + 18, y + 12, '⚔ ' + amount, {
          fontFamily: 'Arial, Tahoma, sans-serif', fontSize: '10px', color: '#5b241b',
          backgroundColor: '#f7efd9', padding: { x: 3, y: 2 }, stroke: '#f7efd9', strokeThickness: 2,
        }).setOrigin(0, 0.5).setResolution(2);
        troop.setDepth(7);
        world.add(troop);
      }
    }
  }

  /**
   * Physical geography layer for the 1428 campaign map.
   * Coast and relief come from the terrain raster; these river and mountain
   * traces are strategic illustrations placed in geographic coordinates.
   */
  private drawHistoricalPhysicalFeatures(world: Phaser.GameObjects.Container): void {
    const rivers = [
      { name: 'SÔNG HỒNG', width: 4, points: [[102.2,22.4],[103.1,22.0],[104.0,21.7],[104.7,21.4],[105.3,21.2],[105.85,21.03],[106.2,20.9],[106.6,20.8]] },
      { name: 'SÔNG MÃ', width: 3, points: [[103.8,20.8],[104.4,20.5],[105.0,20.1],[105.5,19.8],[105.9,19.6]] },
      { name: 'SÔNG CẢ', width: 2.5, points: [[103.8,19.3],[104.4,18.9],[105.0,18.5],[105.5,18.2]] },
      { name: 'SÔNG HƯƠNG', width: 2.5, points: [[107.0,16.5],[107.4,16.45],[107.7,16.45],[108.0,16.5]] },
      { name: 'THU BỒN', width: 2.5, points: [[107.8,15.9],[108.1,15.8],[108.4,15.7],[108.7,15.6]] },
      { name: 'MÊ KÔNG', width: 5, points: [[100.0,21.0],[101.0,19.5],[102.0,18.0],[103.0,16.8],[104.0,15.3],[104.8,13.8],[105.4,12.4],[105.8,11.0],[106.0,10.0]] },
      { name: 'TONLE SAP', width: 3, points: [[103.2,13.5],[103.7,13.2],[104.2,13.0],[104.8,13.2]] },
    ];
    const g=this.add.graphics();
    for(const river of rivers){
      const pts=river.points.map(([lon,lat])=>projectGeoPoint(lon,lat));
      g.lineStyle(river.width+2,0xd8e6df,0.7);
      g.beginPath(); pts.forEach((p,i)=>i===0?g.moveTo(p.x,p.y):g.lineTo(p.x,p.y)); g.strokePath();
      g.lineStyle(river.width,0x4b91a0,0.9);
      g.beginPath(); pts.forEach((p,i)=>i===0?g.moveTo(p.x,p.y):g.lineTo(p.x,p.y)); g.strokePath();
      const labelPoint=pts[Math.floor(pts.length*0.58)];
      const label=this.add.text(labelPoint.x+8,labelPoint.y-8,river.name,{
        fontFamily:'Georgia,serif',fontSize:'10px',fontStyle:'italic',color:'#315d68',
        stroke:'#e8dfc8',strokeThickness:3,
      }).setResolution(2);
      label.setDepth(6); label.setVisible(this.layers.labels); world.add(label); this.labelPool.push(label);
    }

    const ranges=[
      {name:'HOÀNG LIÊN SƠN',points:[[102.1,22.7],[103.0,22.1],[103.8,21.5],[104.2,20.9]]},
      {name:'TRƯỜNG SƠN',points:[[104.0,19.0],[105.0,18.0],[106.0,17.0],[107.0,16.0],[108.0,14.8],[108.4,13.5]]},
      {name:'DÃY AN NAM',points:[[105.0,22.0],[106.0,20.8],[106.7,19.5],[107.2,18.2]]},
    ];
    for(const range of ranges){
      const pts=range.points.map(([lon,lat])=>projectGeoPoint(lon,lat));
      g.lineStyle(11,0x6c7257,0.16); g.beginPath();
      pts.forEach((p,i)=>i===0?g.moveTo(p.x,p.y):g.lineTo(p.x,p.y)); g.strokePath();
      g.lineStyle(2,0x59664a,0.55); g.beginPath();
      pts.forEach((p,i)=>i===0?g.moveTo(p.x,p.y):g.lineTo(p.x,p.y)); g.strokePath();
      for(let i=0;i<pts.length;i++){
        const p=pts[i];
        g.fillStyle(0x687354,0.75); g.fillTriangle(p.x-8,p.y+5,p.x,p.y-9,p.x+8,p.y+5);
        g.fillStyle(0xd7d0b4,0.8); g.fillTriangle(p.x-2,p.y-5,p.x,p.y-9,p.x+2,p.y-5);
      }
      const mid=pts[Math.floor(pts.length/2)];
      const label=this.add.text(mid.x-12,mid.y+13,range.name,{
        fontFamily:'Georgia,serif',fontSize:'10px',fontStyle:'italic',color:'#4b5740',
        stroke:'#e8dfc8',strokeThickness:3,
      }).setResolution(2);
      label.setDepth(6); label.setVisible(this.layers.labels); world.add(label); this.labelPool.push(label);
    }
    g.setDepth(5); world.add(g);
  }

  private drawRealmLabels(world: Phaser.GameObjects.Container): void {
    const realms=[
      {name:'ĐẠI MINH',lon:105.2,lat:26.5,size:22},
      {name:'ĐẠI VIỆT',lon:106.0,lat:19.0,size:24},
      {name:'LAN XANG',lon:102.4,lat:18.6,size:18},
      {name:'BỒN MAN',lon:103.1,lat:19.5,size:14},
      {name:'CHÂN LẠP',lon:103.8,lat:12.1,size:18},
      {name:'CHAMPA',lon:109.1,lat:14.3,size:18},
    ];
    for(const realm of realms){
      const p=projectGeoPoint(realm.lon,realm.lat);
      const label=this.add.text(p.x,p.y,realm.name,{
        fontFamily:'Georgia,serif',fontSize:realm.size+'px',fontStyle:'bold',
        color:'#f5e8c6',backgroundColor:'#293b2bcc',padding:{x:8,y:4},
        stroke:'#18251e',strokeThickness:3,letterSpacing:2,
      }).setOrigin(0.5).setResolution(2);
      label.setDepth(9); label.setVisible(this.layers.labels); world.add(label); this.labelPool.push(label);
    }
    const sea=this.add.text(790,900,'BIỂN ĐÔNG',{
      fontFamily:'Georgia,serif',fontSize:'26px',fontStyle:'italic',
      color:'#e3eee5',stroke:'#527783',strokeThickness:3,letterSpacing:4,
    }).setOrigin(0.5).setAlpha(0.88).setResolution(2);
    sea.setAngle(-8); sea.setDepth(2); world.add(sea); this.labelPool.push(sea);
  }

  private drawAdministrativeEraLabels(world: Phaser.GameObjects.Container): void {
    this.administrativeEraLabelPool.forEach((label) => label.destroy());
    this.administrativeEraLabelPool = [];

    // These are schematic era captions, not reconstructed administrative borders.
    // Switch the visible system when the campaign crosses the 1466 reform.
    const year = this.displayedYear;
    const labels = year < 1466
      ? [
          { name: 'ĐÔNG ĐẠO', lon: 106.8, lat: 21.0 },
          { name: 'BẮC ĐẠO', lon: 105.8, lat: 22.1 },
          { name: 'TÂY ĐẠO', lon: 103.8, lat: 21.0 },
          { name: 'NAM ĐẠO', lon: 105.4, lat: 19.2 },
          { name: 'HẢI TÂY ĐẠO', lon: 106.4, lat: 17.1 },
        ]
      : [
          {
            name: year >= 1471 ? '13 ĐẠO THỪA TUYÊN' : '12 ĐẠO THỪA TUYÊN',
            lon: 105.65,
            lat: 20.0,
          },
          {
            name: year >= 1469 ? 'PHỦ PHỤNG THIÊN' : 'PHỦ TRUNG ĐÔ',
            lon: 105.85,
            lat: 21.12,
          },
        ];

    for (const item of labels) {
      const point = projectGeoPoint(item.lon, item.lat);
      const label = this.add.text(point.x, point.y, item.name, {
        fontFamily: 'Arial, Tahoma, sans-serif',
        fontSize: year < 1466 ? '13px' : '12px',
        fontStyle: 'bold',
        color: '#f8edcf',
        backgroundColor: '#344638cc',
        padding: { x: 6, y: 4 },
        stroke: '#17251e',
        strokeThickness: 2,
      }).setOrigin(0.5).setResolution(2);
      label.setDepth(7);
      label.setVisible(this.layers.labels);
      world.add(label);
      this.administrativeEraLabelPool.push(label);
    }
  }

  setCurrentYear(year: number): void {
    if (!Number.isFinite(year) || year === this.displayedYear) return;
    this.displayedYear = year;
    if (this.mapReady && this.geographicMapReady && this.worldContainer) {
      this.drawAdministrativeEraLabels(this.worldContainer);
    }
  }

  private drawModernSovereigntyMarkers(world: Phaser.GameObjects.Container): void {
    const g = this.add.graphics();
    const islands = [{ x: 1245, y: 500 }, { x: 1305, y: 745 }];
    for (const island of islands) {
      g.fillStyle(0xcbbd91, 1);
      g.lineStyle(1.5, 0x5d503b, 0.9);
      g.fillEllipse(island.x, island.y, 24, 10);
      g.strokeEllipse(island.x, island.y, 24, 10);
      g.fillEllipse(island.x - 12, island.y - 6, 8, 4);
      g.fillEllipse(island.x + 13, island.y + 5, 7, 3);
    }
    const hs = this.add.text(1245, 470, 'HOÀNG SA\n(VIET NAM)', {
      fontFamily: 'Arial, Tahoma, sans-serif', fontSize: '12px', color: '#3b2d1c',
      align: 'center', fontStyle: 'bold', stroke: '#e6d8b5', strokeThickness: 3,
    }).setOrigin(0.5);
    const ts = this.add.text(1305, 715, 'TRƯỜNG SA\n(VIET NAM)', {
      fontFamily: 'Arial, Tahoma, sans-serif', fontSize: '12px', color: '#3b2d1c',
      align: 'center', fontStyle: 'bold', stroke: '#e6d8b5', strokeThickness: 3,
    }).setOrigin(0.5);
    world.add([g, hs, ts]);
  }

  private drawTerrainDecorations(world: Phaser.GameObjects.Container): void {
    const g = this.add.graphics();
    // Forest / plains texture hints, scattered inside land area
    for (let i = 0; i < 220; i++) {
      const x = 100 + Math.random() * 1000;
      const y = 60 + Math.random() * 880;
      if (x > 1010 && y > 160) continue; // skip sea area
      if (Math.random() < 0.55) {
        g.fillStyle(0x5f7a4a, 0.35);
        g.fillCircle(x, y, 3 + Math.random() * 4);
      } else {
        g.lineStyle(1, 0x8a7355, 0.4);
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 2, y - 5);
        g.moveTo(x + 3, y);
        g.lineTo(x + 4, y - 4);
        g.strokePath();
      }
    }
    world.add(g);
  }

  private drawMountain(g: Phaser.GameObjects.Graphics, cx: number, cy: number, size: number): void {
    g.fillStyle(PALETTE.mountainShadow, 0.55);
    g.beginPath();
    g.moveTo(cx - size, cy + size * 0.6);
    g.lineTo(cx, cy - size * 0.8);
    g.lineTo(cx + size, cy + size * 0.6);
    g.closePath();
    g.fillPath();

    g.fillStyle(PALETTE.mountain, 0.9);
    g.beginPath();
    g.moveTo(cx - size * 0.7, cy + size * 0.5);
    g.lineTo(cx - size * 0.1, cy - size * 0.6);
    g.lineTo(cx + size * 0.25, cy + size * 0.5);
    g.closePath();
    g.fillPath();
  }

  private drawCompassRose(world: Phaser.GameObjects.Container): void {
    const cx = MAP_WIDTH - 130;
    const cy = 130;
    const g = this.add.graphics();
    g.lineStyle(2, PALETTE.ink, 0.7);
    g.beginPath();
    g.moveTo(cx, cy - 40);
    g.lineTo(cx, cy + 40);
    g.moveTo(cx - 40, cy);
    g.lineTo(cx + 40, cy);
    g.strokePath();

    g.fillStyle(PALETTE.ink, 0.75);
    g.beginPath();
    g.moveTo(cx, cy - 48);
    g.lineTo(cx - 10, cy);
    g.lineTo(cx + 10, cy);
    g.closePath();
    g.fillPath();

    const label = this.add
      .text(cx, cy - 62, 'B', {
        fontFamily: 'Arial, Tahoma, sans-serif',
        fontSize: '20px',
        color: '#4a3826',
      })
      .setOrigin(0.5);
    world.add([g, label]);
  }

  private addProvinceLabels(world: Phaser.GameObjects.Container): void {
    for (const province of PROVINCES) {
      const anchor = GEO_ANCHORS.find((item) => item.id === province.id);
      if (!anchor) continue;
      const point = projectGeoPoint(anchor.lon, anchor.lat);
      const label = this.add
        .text(point.x, point.y, province.name, {
          fontFamily: 'Arial, Tahoma, sans-serif',
          fontSize: '13px',
          color: '#3b2d1c',
          align: 'center',
          wordWrap: { width: 110 },
        })
        .setOrigin(0.5)
        .setResolution(2);
      label.setDepth(2);
      world.add(label);
      this.labelPool.push(label);
    }
  }

  /** Gameplay symbols for settlements, resources and ports. Only named provincial/capital seats
   * are treated as historically grounded; local markets, villages, mines and ports are simulation markers. */
  private drawSettlementResourceIcons(world: Phaser.GameObjects.Container): void {
    for (const province of PROVINCES) {
      const anchor = GEO_ANCHORS.find((item) => item.id === province.id);
      if (!anchor) continue;
      const point = projectGeoPoint(anchor.lon, anchor.lat);
      const settlements = SETTLEMENTS_BY_PROVINCE[province.id] ?? [];
      settlements.forEach((settlement, index) => {
        const icon = settlement.kind === 'citadel' ? (province.isCapital ? '👑' : '🏯')
          : settlement.kind === 'fortified-town' ? '🛡️'
          : settlement.kind === 'market-town' ? '🏘️' : '🌾';
        const offset = settlement.kind === 'citadel' ? { x: 0, y: -20 }
          : settlement.kind === 'market-town' ? { x: -19, y: 25 }
          : settlement.kind === 'village' ? { x: 19, y: 27 } : { x: 0, y: 42 };
        const marker = this.add.text(point.x + offset.x, point.y + offset.y, icon, {
          fontFamily: 'Arial, sans-serif', fontSize: settlement.kind === 'citadel' ? '17px' : '13px',
          backgroundColor: '#f5ead0cc', padding: { x: 2, y: 1 },
          stroke: '#f7efd9', strokeThickness: 2,
        }).setOrigin(0.5).setResolution(2);
        marker.setDepth(8);
        marker.setVisible(false);
        world.add(marker);
        this.settlementIconPool.push(marker);
      });

      const resources = RESOURCES_BY_PROVINCE[province.id] ?? [];
      resources.forEach((resource, index) => {
        const icon = resource.kind === 'mineral' ? '⛏️'
          : resource.kind === 'forest' ? '🌲'
          : resource.kind === 'agriculture' ? '🌾'
          : resource.kind === 'fisheries' ? '🐟' : '🛶';
        const marker = this.add.text(point.x + 31 + (index % 2) * 13, point.y - 8 + Math.floor(index / 2) * 15, icon, {
          fontFamily: 'Arial, sans-serif', fontSize: '13px',
          backgroundColor: '#f5ead0cc', padding: { x: 2, y: 1 },
          stroke: '#f7efd9', strokeThickness: 2,
        }).setOrigin(0.5).setResolution(2);
        marker.setDepth(8);
        marker.setVisible(false);
        world.add(marker);
        this.resourceIconPool.push(marker);
      });

      if (PORTS_BY_PROVINCE[province.id]) {
        const port = this.add.text(point.x - 31, point.y - 8, '⚓', {
          fontFamily: 'Arial, sans-serif', fontSize: '14px',
          backgroundColor: '#e2eee9dd', padding: { x: 2, y: 1 },
          stroke: '#f7efd9', strokeThickness: 2,
        }).setOrigin(0.5).setResolution(2);
        port.setDepth(8);
        port.setVisible(false);
        world.add(port);
        this.portIconPool.push(port);
      }
    }
  }

  private addSettlementLabels(world: Phaser.GameObjects.Container): void {
    for (const province of PROVINCES) {
      const settlements = SETTLEMENTS_BY_PROVINCE[province.id] ?? [];
      const anchor = GEO_ANCHORS.find((item) => item.id === province.id);
      if (!anchor) continue;
      const projected = projectGeoPoint(anchor.lon, anchor.lat);
      settlements.forEach((settlement, index) => {
        const local = settlement.kind === 'village';
        const citadel = settlement.kind === 'citadel';
        const x = projected.x + (citadel ? 0 : (index % 2) ? 28 : -28);
        const y = projected.y + (citadel ? 20 : 31 + Math.floor(index / 2) * 12);
        const label = this.add.text(x, y, settlement.name, {
          fontFamily: 'Arial, Tahoma, sans-serif',
          fontSize: citadel ? '10px' : local ? '8px' : '9px',
          color: local ? '#6c5a3c' : citadel ? '#6f2e1d' : '#5b321e',
          backgroundColor: citadel ? '#f4e5bf' : '#e6d8b5cc',
          padding: { x: 2, y: 1 },
          align: 'center',
          wordWrap: { width: 90 },
        }).setOrigin(0.5).setResolution(2);
        label.setDepth(4);
        label.setVisible(false);
        world.add(label);
        this.detailPool.push({ label, minZoom: citadel ? 0.8 : local ? 2.1 : 1.35 });
      });
    }
  }

  private refreshMapDetail(zoom: number): void {
    this.detailPool.forEach(({ label, minZoom }) => label.setVisible(this.layers.labels && zoom >= minZoom));
    this.settlementIconPool.forEach((icon) => icon.setVisible(this.layers.settlements && zoom >= 0.48));
    this.portIconPool.forEach((icon) => icon.setVisible(this.layers.ports && zoom >= 0.62));
    this.resourceIconPool.forEach((icon) => icon.setVisible(this.layers.resources && zoom >= 0.68));
    const labelsVisible = this.layers.labels && zoom < 2.15;
    this.labelPool.forEach((label) => label.setVisible(labelsVisible));
    this.administrativeEraLabelPool.forEach((label) => label.setVisible(labelsVisible));
    this.detailPool.forEach(({ label, minZoom }) => label.setVisible(this.layers.labels && zoom >= minZoom));
  }

  private drawBorders(world: Phaser.GameObjects.Container): void {
    const g = this.add.graphics();
    // Legacy strategic-region outlines stay faint during the geographic transition.
    // The visible administrative reference layer is drawn separately above them.
    g.lineStyle(1.1, PALETTE.ink, 0.2);
    for (const province of PROVINCES) {
      g.beginPath();
      province.polygon.forEach((p: { x: number; y: number }, i: number) =>
        i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)
      );
      g.closePath();
      g.strokePath();
    }
    g.setDepth(3);
    g.setVisible(this.layers.borders);
    this.borderGraphics = g;
    world.add(g);
  }

  setLayers(next: Partial<{ labels: boolean; borders: boolean; terrain: boolean; settlements: boolean; resources: boolean; ports: boolean }>): void {
    this.layers = { ...this.layers, ...next };
    // React effects can run before Phaser has created the camera and map objects.
    if (!this.mapReady || !this.cameras?.main) return;
    const labelsVisible = this.layers.labels && this.cameras.main.zoom < 2.15;
    this.labelPool.forEach((label) => label.setVisible(labelsVisible));
    this.administrativeEraLabelPool.forEach((label) => label.setVisible(labelsVisible));
    this.detailPool.forEach(({ label, minZoom }) => label.setVisible(this.layers.labels && this.cameras.main.zoom >= minZoom));
    this.settlementIconPool.forEach((icon) => icon.setVisible(this.layers.settlements && this.cameras.main.zoom >= 0.48));
    this.portIconPool.forEach((icon) => icon.setVisible(this.layers.ports && this.cameras.main.zoom >= 0.62));
    this.resourceIconPool.forEach((icon) => icon.setVisible(this.layers.resources && this.cameras.main.zoom >= 0.68));
    this.borderGraphics?.setVisible(this.layers.borders);
    this.adminBoundaryGraphics?.setVisible(this.layers.borders);
    // Province fills are gameplay information, not decorative border lines.
    // Keep them visible when the player switches off the border overlay.
    this.terrainContainer?.setVisible(this.layers.terrain);
    // The campaign artwork is the permanent board background. The terrain toggle
    // controls only optional terrain overlays; it must never hide the map itself.
    this.terrainBaseImage?.setVisible(true);
    // Repaint geographic province outlines immediately; their stroke alpha is
    // controlled by the border-layer toggle.
    this.redrawProvinces();
  }

  /**
   * Read-only minimap preview. It mirrors the campaign artwork and current
   * camera viewport; it deliberately has no pointer handlers or hit targets.
   */
  private createMinimap(): void {
    if (!this.textures.exists(this.terrainBaseKey)) return;
    const width = 108;
    const height = width * MAP_HEIGHT / MAP_WIDTH;
    const padding = 6;
    const panelWidth = width + padding * 2;
    const panelHeight = height + padding * 2;

    const panel = this.add.graphics();
    panel.fillStyle(0x17251e, 0.88);
    panel.fillRoundedRect(0, 0, panelWidth, panelHeight, 5);
    panel.lineStyle(1, 0xd9c9a2, 0.9);
    panel.strokeRoundedRect(0, 0, panelWidth, panelHeight, 5);

    const preview = this.add.image(padding, padding, this.terrainBaseKey)
      .setOrigin(0)
      .setDisplaySize(width, height);
    const viewport = this.add.graphics();

    this.minimapContainer = this.add.container(0, 0, [panel, preview, viewport]);
    this.minimapContainer.setScrollFactor(0).setDepth(10000);
    this.minimapViewport = viewport;
    this.layoutMinimap();
  }

  private layoutMinimap(): void {
    if (!this.minimapContainer) return;
    const width = 108;
    const height = width * MAP_HEIGHT / MAP_WIDTH;
    const padding = 6;
    const margin = 12;
    this.minimapContainer.setPosition(
      Math.max(margin, this.scale.width - width - padding * 2 - margin),
      Math.max(margin, this.scale.height - height - padding * 2 - margin),
    );
  }

  update(): void {
    if (!this.minimapContainer || !this.minimapViewport || !this.cameras?.main) return;
    this.layoutMinimap();

    const width = 108;
    const height = width * MAP_HEIGHT / MAP_WIDTH;
    const padding = 6;
    const view = this.cameras.main.worldView;
    const left = Phaser.Math.Clamp(view.x / MAP_WIDTH, 0, 1);
    const top = Phaser.Math.Clamp(view.y / MAP_HEIGHT, 0, 1);
    const right = Phaser.Math.Clamp((view.x + view.width) / MAP_WIDTH, 0, 1);
    const bottom = Phaser.Math.Clamp((view.y + view.height) / MAP_HEIGHT, 0, 1);
    const x = padding + left * width;
    const y = padding + top * height;
    const w = Math.max(0, right - left) * width;
    const h = Math.max(0, bottom - top) * height;

    this.minimapViewport.clear();
    this.minimapViewport.fillStyle(0xf8e9b8, 0.12);
    this.minimapViewport.fillRect(x, y, w, h);
    this.minimapViewport.lineStyle(1.5, 0xffe8a3, 1);
    this.minimapViewport.strokeRect(x, y, w, h);
  }

  private setupCamera(): void {
    const cam = this.cameras.main;
    cam.setBackgroundColor('#a9c6c5');
    cam.setBounds(WORLD_BOUNDS.x, WORLD_BOUNDS.y, WORLD_BOUNDS.width, WORLD_BOUNDS.height);
    this.fitWorldToViewport();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.fitWorldToViewport, this);
    this.refreshMapDetail(cam.zoom);

    this.input.on('wheel', (_p: unknown, _o: unknown, _dx: number, dy: number) => {
      const next = Phaser.Math.Clamp(cam.zoom - dy * 0.0015, MIN_ZOOM, MAX_ZOOM);
      const pointer = this.input.activePointer;
      if (dy !== 0) {
        const worldPointBefore = cam.getWorldPoint(pointer.x, pointer.y);
        cam.setZoom(next);
        const worldPointAfter = cam.getWorldPoint(pointer.x, pointer.y);
        cam.scrollX += worldPointBefore.x - worldPointAfter.x;
        cam.scrollY += worldPointBefore.y - worldPointAfter.y;
        this.refreshMapDetail(next);
      }
    });

    // Start a pan only after the pointer moves beyond a small drag threshold.
    // A normal click therefore remains a province selection, not a map drag.
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (!pointer.leftButtonDown() && !pointer.middleButtonDown()) return;
      this.dragState = { active: true, dragged: false, startX: pointer.x, startY: pointer.y, x: pointer.x, y: pointer.y };
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (!this.dragState.active || !pointer.isDown) return;

      const totalDistance = Phaser.Math.Distance.Between(
        this.dragState.startX,
        this.dragState.startY,
        pointer.x,
        pointer.y
      );
      if (!this.dragState.dragged && totalDistance < 6) return;
      this.dragState.dragged = true;

      const dx = pointer.x - this.dragState.x;
      const dy = pointer.y - this.dragState.y;
      cam.scrollX -= dx / cam.zoom;
      cam.scrollY -= dy / cam.zoom;
      this.dragState.x = pointer.x;
      this.dragState.y = pointer.y;
    });

    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      if (this.pendingProvinceClick && !this.dragState.dragged && pointer.leftButtonReleased()) {
        this.cfg.callbacks.onProvinceClick(this.pendingProvinceClick);
      }
      this.pendingProvinceClick = null;
      this.dragState.active = false;
    });
    this.input.on('pointerupoutside', () => {
      this.pendingProvinceClick = null;
      this.dragState.active = false;
    });
  }

  private fitWorldToViewport(): void {
    const cam = this.cameras.main;
    const width = Math.max(1, this.scale.width);
    const height = Math.max(1, this.scale.height);
    const fit = Math.min(width / MAP_WIDTH, height / MAP_HEIGHT);

    // Fit once on first boot. A responsive resize must not unexpectedly reset
    // the player's zoom and pan position in the middle of inspecting a province.
    if (!this.cameraInitialized) {
      cam.setZoom(Math.max(0.2, Math.min(fit, 1.25)));
      cam.centerOn(MAP_WIDTH / 2, MAP_HEIGHT / 2);
      this.cameraInitialized = true;
    }
    this.refreshMapDetail(cam.zoom);
    cam.setDeadzone(0, 0);
    this.layoutMinimap();
  }

  /** Repaint every province based on owner + hover + selection. */
  redrawProvinces(): void {
    const state = this.cfg.getState();
    for (const render of this.provinceRenders) {
      const province = PROVINCES.find((p) => p.id === render.id);
      if (!province) continue;

      const owner = state.provinceOwners[province.id] as NationId | undefined;
      const admin = state.provinceAdministration?.[province.id];
      const terrainColors: Record<string, number> = { plains: 0x8eaa69, hills: 0xb49a64, mountains: 0x88847b, coast: 0x6e9eaa, river_delta: 0x72a77d };
      const baseColor = this.overlay === 'terrain'
        ? (terrainColors[province.terrain] ?? PALETTE.parchmentDark)
        : this.overlay === 'order'
          ? ((value: number) => value >= 70 ? 0x4f8b55 : value >= 45 ? 0xc5a94d : 0xb85b49)(admin?.order ?? 50)
          : owner ? PALETTE.nation[owner] : PALETTE.parchmentDark;
      const isSelected = this.selectedId === province.id;
      const isHovered = this.hoveredId === province.id;

      const g = render.graphics;
      g.clear();
      // Keep ownership tint subtle so the real terrain and modern geographic outlines
      // remain readable. Selection/hover still provide a clear interaction cue.
      g.fillStyle(baseColor, isSelected ? 0.5 : isHovered ? 0.18 : 0.035);
      g.beginPath();
      province.polygon.forEach((p: { x: number; y: number }, i: number) =>
        i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)
      );
      g.closePath();
      g.fillPath();

      if (isSelected) {
        g.lineStyle(4, PALETTE.selected, 1);
        g.beginPath();
        province.polygon.forEach((p: { x: number; y: number }, i: number) =>
          i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)
        );
        g.closePath();
        g.strokePath();
      }
    }
    for (const render of this.geographicProvinceRenders) {
      const province = PROVINCES.find((item) => item.id === render.provinceId);
      if (!province) continue;
      const owner = state.provinceOwners[province.id] ?? province.owner;
      const selected = this.selectedId === province.id;
      const hovered = this.hoveredId === province.id;
      const terrainColors: Record<string, number> = { plains: 0x8eaa69, hills: 0xb49a64, mountains: 0x88847b, coast: 0x6e9eaa, river_delta: 0x72a77d };
      const tint = this.overlay === 'terrain'
        ? terrainColors[province.terrain]
        : this.overlay === 'order'
          ? ((value: number) => value >= 70 ? 0x4f8b55 : value >= 45 ? 0xc5a94d : 0xb85b49)(state.provinceAdministration?.[province.id]?.order ?? 50)
          : PALETTE.nation[owner as NationId] ?? 0x9a8d6e;
      const graphics = render.graphics;
      graphics.clear();
      graphics.fillStyle(tint, selected ? 0.46 : hovered ? 0.2 : 0.035);
      graphics.lineStyle(
        selected ? 3.5 : 1.25,
        selected ? PALETTE.selected : render.borderColor,
        selected ? 1 : this.layers.borders ? 0.38 : 0,
      );
      graphics.beginPath();
      render.points.forEach((point, index) => index === 0 ? graphics.moveTo(point.x, point.y) : graphics.lineTo(point.x, point.y));
      graphics.closePath();
      graphics.fillPath();
      graphics.strokePath();
    }
  }

  setOverlay(overlay: 'nation' | 'terrain' | 'order'): void {
    this.overlay = overlay;
    if (this.mapReady) this.redrawProvinces();
  }

  setSelected(provinceId: string | null): void {
    this.selectedId = provinceId;
    if (this.mapReady) this.redrawProvinces();
  }

  centerOn(provinceId: string): void {
    if (!this.mapReady || !this.cameras?.main) return;
    const province = PROVINCES.find((p) => p.id === provinceId);
    const anchor = GEO_ANCHORS.find((item) => item.id === provinceId);
    if (!province || !anchor) return;
    const point = projectGeoPoint(anchor.lon, anchor.lat);
    this.cameras.main.pan(point.x, point.y, 350, 'Sine.easeInOut');
  }
}
