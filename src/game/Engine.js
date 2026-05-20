import * as THREE from 'three';
// --- Game Constants & Variables ---
const LANE_WIDTH = 4;
const LANES = [-LANE_WIDTH, 0, LANE_WIDTH];
let currentLane = 1;

const PLAYER_Y_BASE = 0; 
let playerYVel = 0;
const GRAVITY_BASE = -80.0; // Very strong base gravity for quicker deceleration at peak
const JUMP_FORCE = 28.0;    // More explosive initial jump to compensate
const FALL_GRAVITY_MULTIPLIER = 1.4; // Slightly less heavy downward pull so fall arc feels natural
const SLIDE_DURATION = 0.55; // Snappier slide duration
const SLIDE_SCALE_Y = 0.35;
const SLIDE_SCALE_XZ = 1.4;
const FAST_FALL_VELOCITY = -45.0; // Instant drop from air

// --- Finite State Machine (FSM) ---
const State = {
    RUNNING: 'RUNNING',
    JUMPING: 'JUMPING',
    FALLING: 'FALLING',
    CROUCHING: 'CROUCHING', // Airborne slide
    SLIDING: 'SLIDING',     // Grounded slide
    DEAD: 'DEAD'
};

const stateMachine = {
    current: State.RUNNING,
    
    changeTo(newState) {
        if (this.current === State.DEAD) return;
        if (this.current === newState) return;

        // --- Entry Logic ---
        switch(newState) {
            case State.JUMPING:
                playerYVel = JUMP_FORCE;
                playSound('jump');
                // Jump Impact Ring
                for(let d=0; d<8; d++) {
                    const angle = (Math.PI * 2 / 8) * d;
                    vfxManager.spawn('dust', 
                        new THREE.Vector3(player.position.x, 0.2, player.position.z),
                        new THREE.Vector3(Math.cos(angle)*0.2, 0.05, Math.sin(angle)*0.2),
                        0.5
                    );
                }
                break;
            case State.CROUCHING:
                playerYVel = FAST_FALL_VELOCITY;
                playSound('slide');
                break;
            case State.SLIDING:
                slideTime = SLIDE_DURATION;
                playerVelocityZ = -12.0; // Momentum carry lunge
                playSound('slide');
                break;
            case State.DEAD:
                isGameOver = true;
                gameStarted = false;
                uiCallbacks.onGameOver();
                cameraShake = 1.0;
                playSound('crash');
                // Explosion VFX
                for(let i=0; i<30; i++) {
                    vfxManager.spawn('spark',
                        new THREE.Vector3(player.position.x, player.position.y + 1, player.position.z),
                        new THREE.Vector3((Math.random()-0.5)*1.5, Math.random()*1.5, (Math.random()-0.5)*1.5),
                        1.0 + Math.random() * 0.5
                    );
                    vfxManager.spawn('dust',
                        new THREE.Vector3(player.position.x, player.position.y + 1, player.position.z),
                        new THREE.Vector3((Math.random()-0.5)*0.5, Math.random()*0.5, (Math.random()-0.5)*0.5),
                        1.5
                    );
                }
                break;
        }
        
        this.current = newState;
    },

    handleInput(key) {
        if (this.current === State.DEAD) return;

        if (key === 'ArrowUp' || key === 'w' || key === ' ') {
            if (this.current === State.RUNNING || this.current === State.SLIDING) {
                this.changeTo(State.JUMPING);
            }
        }
        
        if (key === 'ArrowDown' || key === 's') {
            if (this.current === State.RUNNING) {
                this.changeTo(State.SLIDING);
            } else if (this.current === State.JUMPING || this.current === State.FALLING) {
                this.changeTo(State.CROUCHING);
            }
        }
    },

    update(delta, deltaScalar) {
        if (this.current === State.DEAD) return;

        // Vertical Physics
        if (this.current === State.JUMPING || this.current === State.FALLING || this.current === State.CROUCHING) {
            let currentGravity = GRAVITY_BASE;
            if (playerYVel < 0) currentGravity *= FALL_GRAVITY_MULTIPLIER;
            
            playerYVel += currentGravity * delta;
            player.position.y += playerYVel * delta;

            // State Transitions based on Physics
            if (playerYVel <= 0 && this.current === State.JUMPING) {
                this.changeTo(State.FALLING);
            }

            if (player.position.y <= 0) {
                player.position.y = 0;
                playerYVel = 0;
                // If we were crouching (fast fall), transition to sliding
                if (this.current === State.CROUCHING) {
                    this.changeTo(State.SLIDING);
                } else {
                    this.changeTo(State.RUNNING);
                    landTime = 0.2; // Seconds
                    squashStretch.y = 0.4;
                    squashStretch.xz = 1.4;
                }
                
                cameraShake = 0.6;
                playSound('land');
                
                for(let d=0; d<12; d++) {
                    const angle = (Math.PI * 2 / 12) * d;
                    vfxManager.spawn('dust', 
                        new THREE.Vector3(player.position.x, 0.1, player.position.z),
                        new THREE.Vector3(Math.cos(angle)*0.3, 0.1, Math.sin(angle)*0.3),
                        1.0
                    );
                }
            }
        }

        // Z-Axis Momentum & Friction
        if (this.current === State.SLIDING) {
            playerVelocityZ *= Math.pow(0.85, deltaScalar); // Friction slowdown
            
            // Continuous heavy dust trail
            if (Math.random() > 0.3) {
                vfxManager.spawn('dust',
                    new THREE.Vector3(player.position.x + (Math.random()-0.5)*0.8, 0.1, player.position.z + 0.5),
                    new THREE.Vector3(0, 0, 0),
                    1.2
                );
            }
        } else {
            // Spring back to base position smoothly
            playerVelocityZ += (0 - player.position.z) * 0.1 * deltaScalar;
            playerVelocityZ *= Math.pow(0.8, deltaScalar); // Damping
        }
        player.position.z += playerVelocityZ * delta;

        // Grounded Slide Logic
        if (this.current === State.SLIDING) {
            slideTime -= delta;
            if (slideTime <= 0) {
                this.changeTo(State.RUNNING);
            }
        }
    }
};

// --- Advanced Movement & Animation State ---
const clock = new THREE.Clock();
let animTime = 0;
const ANIM_FPS = 15; // Target "sprite" frame rate
const TARGET_FPS = 60; // For delta-time normalization
let runTime = 0;
let blinkTimer = 0;
let sparkTimer = 0; 
let playerVelocityX = 0;
const X_SPRING_STIFFNESS = 250.0;
const X_SPRING_DAMPING = 25.0;
let playerVelocityZ = 0;
const MAX_RUN_SPEED = 1.0;
const ACCELERATION = 0.005;
const laneChangeSpeed = 0.35; // Snappy lane switching lerp factor

let squashStretch = { y: 1, xz: 1 };
let landTime = 0;
let duckTime = 0;
let slideTime = 0;

let gameSpeed = 0; // Starts at 0, accelerates to base
const BASE_GAME_SPEED = 0.8;
let score = 0;
let isGameOver = false;
let gameStarted = false;

const obstacles = [];
const coins = [];
const skyObjects = []; // For birds and planes

const OBSTACLE_SPAWN_Z = -300;
const OBSTACLE_DESPAWN_Z = 50;

// --- Logical Collision State ---
const playerHitbox = new THREE.Box3();
const playerHitboxHelper = new THREE.Box3Helper(playerHitbox, 0x00ff00);
// scene.add(playerHitboxHelper); // Enable for debugging

function updatePlayerHitbox() {
    // Define a stable logical box that ignores limb flailing
    const width = 0.8;
    const depth = 0.6;
    let height = 2.4;
    let yOffset = 1.2; // Center of the standing box

    if (stateMachine.current === State.SLIDING || stateMachine.current === State.CROUCHING) {
        height = 0.8; // Lower hitbox for sliding/crouching
        yOffset = 0.4;
    }

    const min = new THREE.Vector3(
        player.position.x - width / 2,
        player.position.y, // Base is at player Y
        player.position.z - depth / 2
    );
    const max = new THREE.Vector3(
        player.position.x + width / 2,
        player.position.y + height,
        player.position.z + depth / 2
    );
    playerHitbox.set(min, max);
}

// --- VFX & Camera State ---
// VFX Manager handled by ParticleManager instance
let cameraShake = 0;
let baseFov = 60;

// --- Procedural Audio System ---
const AudioContext = window.AudioContext || window.webkitAudioContext;
let audioCtx;
let trainRumbleGain;
let ambientGain;

function initAudio() {
    if (!audioCtx) {
        audioCtx = new AudioContext();
        startAmbientSound();
    }
}

function playSound(type) {
    if (!audioCtx) return;
    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    
    const now = audioCtx.currentTime;
    
    switch(type) {
        case 'jump':
            // Jump Woosh
            osc.type = 'sine';
            osc.frequency.setValueAtTime(150, now);
            osc.frequency.exponentialRampToValueAtTime(600, now + 0.3);
            gainNode.gain.setValueAtTime(0.4, now);
            gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.3);
            osc.start(now); osc.stop(now + 0.3);
            
            // Add air noise
            const jBufferSize = audioCtx.sampleRate * 0.3;
            const jBuffer = audioCtx.createBuffer(1, jBufferSize, audioCtx.sampleRate);
            const jData = jBuffer.getChannelData(0);
            for (let i = 0; i < jBufferSize; i++) jData[i] = Math.random() * 2 - 1;
            const jNoise = audioCtx.createBufferSource();
            jNoise.buffer = jBuffer;
            const jFilter = audioCtx.createBiquadFilter();
            jFilter.type = 'highpass';
            jFilter.frequency.value = 800;
            const jGain = audioCtx.createGain();
            jGain.gain.setValueAtTime(0.1, now);
            jGain.gain.exponentialRampToValueAtTime(0.01, now + 0.3);
            jNoise.connect(jFilter); jFilter.connect(jGain); jGain.connect(audioCtx.destination);
            jNoise.start(now);
            break;
        case 'land':
            osc.type = 'square';
            osc.frequency.setValueAtTime(100, now);
            osc.frequency.exponentialRampToValueAtTime(50, now + 0.15);
            gainNode.gain.setValueAtTime(0.6, now);
            gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
            osc.start(now); osc.stop(now + 0.15);
            break;
        case 'step_concrete':
        case 'step_metal':
            // White noise burst for footsteps
            const bufferSize = audioCtx.sampleRate * 0.05;
            const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
            const data = buffer.getChannelData(0);
            for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
            const noise = audioCtx.createBufferSource();
            noise.buffer = buffer;
            
            const bpFilter = audioCtx.createBiquadFilter();
            bpFilter.type = 'bandpass';
            bpFilter.frequency.value = type === 'step_metal' ? 2000 : 800; // Different pitch for surface
            
            const noiseGain = audioCtx.createGain();
            noiseGain.gain.setValueAtTime(type === 'step_metal' ? 0.05 : 0.15, now);
            noiseGain.gain.exponentialRampToValueAtTime(0.01, now + 0.05);
            
            noise.connect(bpFilter); bpFilter.connect(noiseGain); noiseGain.connect(audioCtx.destination);
            noise.start(now);
            
            // Sub-thump for concrete
            if (type === 'step_concrete') {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(80, now);
                osc.frequency.exponentialRampToValueAtTime(40, now + 0.05);
                gainNode.gain.setValueAtTime(0.2, now);
                gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.05);
                osc.start(now); osc.stop(now + 0.05);
            }
            break;
        case 'slide':
            // Friction sound
            const sBufferSize = audioCtx.sampleRate * 0.4;
            const sBuffer = audioCtx.createBuffer(1, sBufferSize, audioCtx.sampleRate);
            const sData = sBuffer.getChannelData(0);
            for (let i = 0; i < sBufferSize; i++) sData[i] = Math.random() * 2 - 1;
            const sNoise = audioCtx.createBufferSource();
            sNoise.buffer = sBuffer;
            
            const sFilter = audioCtx.createBiquadFilter();
            sFilter.type = 'bandpass';
            sFilter.frequency.value = 1500;
            
            const sGain = audioCtx.createGain();
            sGain.gain.setValueAtTime(0.2, now);
            sGain.gain.linearRampToValueAtTime(0.01, now + 0.4);
            
            sNoise.connect(sFilter); sFilter.connect(sGain); sGain.connect(audioCtx.destination);
            sNoise.start(now);
            break;
        case 'coin':
            osc.type = 'sine';
            osc.frequency.setValueAtTime(800, now);
            osc.frequency.exponentialRampToValueAtTime(1200, now + 0.1);
            gainNode.gain.setValueAtTime(0.3, now);
            gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
            osc.start(now); osc.stop(now + 0.1);
            
            // Sparkle
            const osc2 = audioCtx.createOscillator();
            const gain2 = audioCtx.createGain();
            osc2.type = 'triangle';
            osc2.frequency.setValueAtTime(1600, now + 0.05);
            osc2.frequency.exponentialRampToValueAtTime(2000, now + 0.15);
            gain2.gain.setValueAtTime(0, now);
            gain2.gain.setValueAtTime(0.2, now + 0.05);
            gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
            osc2.connect(gain2); gain2.connect(audioCtx.destination);
            osc2.start(now); osc2.stop(now + 0.15);
            break;
        case 'thunder':
            // Deep thunder rumble
            const tBufferSize = audioCtx.sampleRate * 2.5;
            const tBuffer = audioCtx.createBuffer(1, tBufferSize, audioCtx.sampleRate);
            const tData = tBuffer.getChannelData(0);
            for (let i = 0; i < tBufferSize; i++) tData[i] = Math.random() * 2 - 1;
            const tNoise = audioCtx.createBufferSource();
            tNoise.buffer = tBuffer;
            const tFilter = audioCtx.createBiquadFilter();
            tFilter.type = 'lowpass';
            tFilter.frequency.setValueAtTime(100, now);
            tFilter.frequency.linearRampToValueAtTime(50, now + 2.5);
            const tGain = audioCtx.createGain();
            tGain.gain.setValueAtTime(0.8, now);
            tGain.gain.exponentialRampToValueAtTime(0.01, now + 2.5);
            tNoise.connect(tFilter); tFilter.connect(tGain); tGain.connect(audioCtx.destination);
            tNoise.start(now);
            break;
        case 'crash':
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(100, now);
            osc.frequency.exponentialRampToValueAtTime(20, now + 0.6);
            gainNode.gain.setValueAtTime(1.0, now);
            gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.6);
            osc.start(now); osc.stop(now + 0.6);
            
            // Crash noise
            const cBufferSize = audioCtx.sampleRate * 0.5;
            const cBuffer = audioCtx.createBuffer(1, cBufferSize, audioCtx.sampleRate);
            const cData = cBuffer.getChannelData(0);
            for (let i = 0; i < cBufferSize; i++) cData[i] = Math.random() * 2 - 1;
            const cNoise = audioCtx.createBufferSource();
            cNoise.buffer = cBuffer;
            const cFilter = audioCtx.createBiquadFilter();
            cFilter.type = 'lowpass';
            cFilter.frequency.value = 800;
            const cGain = audioCtx.createGain();
            cGain.gain.setValueAtTime(0.8, now);
            cGain.gain.exponentialRampToValueAtTime(0.01, now + 0.5);
            cNoise.connect(cFilter); cFilter.connect(cGain); cGain.connect(audioCtx.destination);
            cNoise.start(now);
            break;
    }
}

function startAmbientSound() {
    if (!audioCtx) return;
    const bufferSize = audioCtx.sampleRate * 2.0; // 2 seconds
    const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    
    // City Background Noise
    const cityNoise = audioCtx.createBufferSource();
    cityNoise.buffer = buffer;
    cityNoise.loop = true;
    const cityFilter = audioCtx.createBiquadFilter();
    cityFilter.type = 'bandpass';
    cityFilter.frequency.value = 600;
    ambientGain = audioCtx.createGain();
    ambientGain.gain.value = 0.03; 
    cityNoise.connect(cityFilter);
    cityFilter.connect(ambientGain);
    ambientGain.connect(audioCtx.destination);
    cityNoise.start();

    // Train Rumble
    const rumbleNoise = audioCtx.createBufferSource();
    rumbleNoise.buffer = buffer;
    rumbleNoise.loop = true;
    const rumbleFilter = audioCtx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 150; 
    trainRumbleGain = audioCtx.createGain();
    trainRumbleGain.gain.value = 0.0; // Starts silent
    rumbleNoise.connect(rumbleFilter);
    rumbleFilter.connect(trainRumbleGain);
    trainRumbleGain.connect(audioCtx.destination);
    rumbleNoise.start();
}


let uiCallbacks = {
  onScoreUpdate: () => {},
  onGameOver: () => {}
};

let containerElement = document.body;

export function init(container, callbacks) {
  if (container) containerElement = container;
  if (callbacks) uiCallbacks = { ...uiCallbacks, ...callbacks };
  
  containerElement.appendChild(renderer.domElement);
  
  window.addEventListener('resize', handleResize);
  document.addEventListener('keydown', handleKeyDown);
  
  if (!animationId) {
      lastTime = performance.now();
      animate(lastTime);
  }
}

export function cleanup() {
  window.removeEventListener('resize', handleResize);
  document.removeEventListener('keydown', handleKeyDown);
  if (animationId) cancelAnimationFrame(animationId);
  animationId = null;
  if (renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
  }
}
// --- Three.js Setup ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87CEEB); 
// Use linear fog to perfectly mask the spawn horizon at OBSTACLE_SPAWN_Z (-300)
scene.fog = new THREE.Fog(0x87CEEB, 150, 300);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 8, 18);
camera.lookAt(0, 2, -40);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
// Append moved to init()

// --- Lighting ---
const ambientLight = new THREE.AmbientLight(0x111122, 0.6); // Deep blue night ambient
scene.add(ambientLight);

const hemiLight = new THREE.HemisphereLight(0x050510, 0x221133, 0.8); // Sky to neon ground reflection
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0x7799cc, 0.8); // Moonlight
dirLight.position.set(100, 200, 100);
dirLight.castShadow = true;
dirLight.shadow.camera.left = -150;
dirLight.shadow.camera.right = 150;
dirLight.shadow.camera.top = 150;
dirLight.shadow.camera.bottom = -150;
dirLight.shadow.mapSize.width = 4096; // Higher res shadows
dirLight.shadow.mapSize.height = 4096;
dirLight.shadow.bias = -0.0005; // Prevent shadow acne
scene.add(dirLight);

// Neon Streetlight (Follows player loosely or illuminates the path)
const neonLight = new THREE.PointLight(0xff00ff, 2.5, 100); // Magenta neon glow
neonLight.position.set(0, 10, -20);
scene.add(neonLight);

// Lightning Flash
const lightningLight = new THREE.DirectionalLight(0xffffff, 0);
lightningLight.position.set(-50, 100, -50);
scene.add(lightningLight);

// --- Materials & Shared Geometries ---
const runnerMat = new THREE.MeshPhysicalMaterial({ color: 0x222222, roughness: 0.4, metalness: 0.1, clearcoat: 0.5 });
const skinMat = new THREE.MeshPhysicalMaterial({ color: 0xffdbac, roughness: 0.6, metalness: 0.1 });
const shoeMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 0.8 });
const shirtMat = new THREE.MeshPhysicalMaterial({ color: 0x00ccff, roughness: 0.4, metalness: 0.2, emissive: 0x002244 });
const pantsMat = new THREE.MeshPhysicalMaterial({ color: 0x111111, roughness: 0.6 });
const capMat = new THREE.MeshPhysicalMaterial({ color: 0xff0033, roughness: 0.5 });
const backpackMat = new THREE.MeshPhysicalMaterial({ color: 0x333333, roughness: 0.7 });
const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const pupilMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
const browMat = new THREE.MeshBasicMaterial({ color: 0x221100 });

// Environmental Materials
const railMat = new THREE.MeshPhysicalMaterial({ color: 0x444455, metalness: 1.0, roughness: 0.15, clearcoat: 1.0 }); // Highly reflective rails for neon
const sleeperMat = new THREE.MeshPhysicalMaterial({ color: 0x111111, roughness: 0.9 });
const concreteMat = new THREE.MeshPhysicalMaterial({ color: 0x111115, roughness: 0.1, metalness: 0.6, clearcoat: 1.0, clearcoatRoughness: 0.1 }); // Ultra-wet road reflections
const metalMat = new THREE.MeshPhysicalMaterial({ color: 0x666677, metalness: 0.9, roughness: 0.3, clearcoat: 0.5 });
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x00ffff, transparent: true, opacity: 0.6, roughness: 0.0, metalness: 1.0, transmission: 0.9, ior: 1.5, emissive: 0x004488 });
const billboardMat = new THREE.MeshBasicMaterial({ color: 0xff00ff }); // Neon sign base
const cloudMat = new THREE.MeshPhysicalMaterial({ color: 0x222233, transparent: true, opacity: 0.6, roughness: 1, emissive: 0x050510 }); // Night clouds
const carMat = new THREE.MeshPhysicalMaterial({ color: 0x111111, metalness: 0.8, roughness: 0.2, clearcoat: 1.0 });
const coinMat = new THREE.MeshPhysicalMaterial({ color: 0xffdd00, metalness: 1.0, roughness: 0.1, emissive: 0xff6600, emissiveIntensity: 0.8 });

const buildingMats = [
    new THREE.MeshPhysicalMaterial({ color: 0x050508, roughness: 0.3, metalness: 0.8 }),
    new THREE.MeshPhysicalMaterial({ color: 0x0a0a10, roughness: 0.4, metalness: 0.6 }),
    new THREE.MeshPhysicalMaterial({ color: 0x111115, roughness: 0.2, metalness: 0.9, clearcoat: 0.5 }),
    new THREE.MeshPhysicalMaterial({ color: 0x08080c, roughness: 0.5, metalness: 0.5 })
];
const trainMat = new THREE.MeshPhysicalMaterial({ color: 0x111122, metalness: 0.9, roughness: 0.2, clearcoat: 1.0 });
const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

// Shared VFX Geometries & Materials
const sharedDustGeo = new THREE.SphereGeometry(0.15, 6, 6);
const sharedDustMat = new THREE.MeshBasicMaterial({color: 0x444455, transparent: true, opacity: 0.3});
const sharedGlowGeo = new THREE.SphereGeometry(0.15, 8, 8);
const sharedGlowMat = new THREE.MeshBasicMaterial({color: 0xff00ff, transparent: true, opacity: 0.8});
const sharedSparkGeo = new THREE.SphereGeometry(0.05, 4, 4);
const sharedSparkMat = new THREE.MeshBasicMaterial({color: 0x00ffff});
const sharedStreakGeo = new THREE.CylinderGeometry(0.01, 0.01, 15, 4); // Thinner, longer streaks for motion blur
const sharedStreakMat = new THREE.MeshBasicMaterial({color: 0x00ffff, transparent: true, opacity: 0.4});
const sharedCoinGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.1, 16);

// --- High-Performance Particle Manager (Object Pooling) ---
class ParticleManager {
    constructor(scene) {
        this.group = new THREE.Group();
        scene.add(this.group);
        this.particles = [];
        this.initPool('dust', sharedDustGeo, sharedDustMat, 150);
        this.initPool('glow', sharedGlowGeo, sharedGlowMat, 50);
        this.initPool('spark', sharedSparkGeo, sharedSparkMat, 100);
        this.initPool('streak', sharedStreakGeo, sharedStreakMat, 40);
        this.initPool('ambient', sharedGlowGeo, new THREE.MeshBasicMaterial({color: 0x00ffff, transparent: true, opacity: 0.3}), 50);
        
        for(let i=0; i<50; i++) {
            this.spawn('ambient', 
                new THREE.Vector3((Math.random()-0.5)*100, Math.random()*30, -Math.random()*150), 
                new THREE.Vector3((Math.random()-0.5)*0.2, (Math.random()-0.5)*0.2, 0), 
                Math.random() * 5 + 5
            );
        }
    }
    initPool(type, geo, mat, count) {
        for(let i=0; i<count; i++) {
            const mesh = new THREE.Mesh(geo, mat);
            mesh.visible = false;
            this.group.add(mesh);
            this.particles.push({ mesh, type, life: 0, velocity: new THREE.Vector3(), active: false });
        }
    }
    spawn(type, pos, vel, life) {
        const p = this.particles.find(p => !p.active && p.type === type);
        if (p) {
            p.active = true;
            p.life = life;
            p.mesh.position.copy(pos);
            if(vel) p.velocity.copy(vel);
            p.mesh.visible = true;
            p.mesh.scale.setScalar(1);
            p.mesh.material.opacity = 1;
            
            if (type === 'streak') p.mesh.rotation.x = Math.PI / 2;
            return p;
        }
    }
    update(deltaScalar, gameSpeed) {
        for(let i=0; i<this.particles.length; i++) {
            const p = this.particles[i];
            if (!p.active) continue;
            
            p.life -= 0.05 * deltaScalar;
            
            if (p.type === 'glow') {
                p.mesh.position.addScaledVector(p.velocity, deltaScalar);
                p.mesh.material.opacity = p.life * 0.5;
            } else if (p.type === 'spark') {
                p.velocity.y -= 0.02 * deltaScalar; // Gravity
                p.mesh.position.addScaledVector(p.velocity, deltaScalar);
                p.mesh.position.z += gameSpeed * deltaScalar;
            } else if (p.type === 'dust') {
                p.mesh.position.addScaledVector(p.velocity, deltaScalar);
                p.mesh.position.y += 0.01 * deltaScalar;
                p.mesh.position.z += gameSpeed * deltaScalar;
                p.mesh.scale.setScalar(Math.max(0.01, p.life));
                p.mesh.material.opacity = p.life * 0.5;
            } else if (p.type === 'streak') {
                p.mesh.position.z += gameSpeed * 5 * deltaScalar;
                p.mesh.scale.y = gameSpeed * 2.5;
                p.mesh.material.opacity = p.life * 0.5;
                if (p.mesh.position.z > 50) p.life = 0;
            } else if (p.type === 'ambient') {
                p.mesh.position.addScaledVector(p.velocity, deltaScalar);
                p.mesh.position.z += gameSpeed * 0.5 * deltaScalar;
                p.mesh.material.opacity = Math.sin((p.life / 10) * Math.PI) * 0.3;
                if (p.mesh.position.z > 20 || p.life <= 0) {
                    p.life = 5 + Math.random() * 5;
                    p.mesh.position.set((Math.random()-0.5)*100, Math.random()*30, -100 - Math.random()*50);
                    p.velocity.set((Math.random()-0.5)*0.2, (Math.random()-0.5)*0.2, 0);
                }
            }

            if (p.life <= 0 && p.type !== 'ambient') {
                p.active = false;
                p.mesh.visible = false;
            }
        }
    }
}
let vfxManager = new ParticleManager(scene);

// --- Advanced World State ---
let worldTime = 0;
let worldDistance = 0;
let nextSpawnDistance = 100; // Safe zone before first spawn
let dayPhase = 0; // 0: day, 1: sunset, 2: night, 3: sunrise
let tunnelMode = false;
let tunnelTime = 0;
const backgroundTrains = [];
const signals = [];

// --- Additional Materials ---
const signalRed = new THREE.MeshBasicMaterial({ color: 0xff0000 });
const signalGreen = new THREE.MeshBasicMaterial({ color: 0x00ff00 });
const npcMat = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.8 });
const tunnelMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 1 });
const boardMat = new THREE.MeshBasicMaterial({ color: 0xffff00 }); // Announcement glow

// --- Premium 3D Cartoon Runner ---
function createPremiumRunner() {
    const group = new THREE.Group();
    const bodyGroup = new THREE.Group();
    group.add(bodyGroup);
    
    // 1. Torso & Hips
    const hips = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 8), pantsMat);
    hips.position.y = 1.0; bodyGroup.add(hips);
    
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.3, 0.8, 10), shirtMat);
    torso.position.y = 1.4; torso.castShadow = true; bodyGroup.add(torso);
    
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 10), shirtMat);
    chest.scale.set(1, 0.6, 1); chest.position.y = 1.7; bodyGroup.add(chest);

    // 2. Head & Face
    const headGroup = new THREE.Group();
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.2), skinMat);
    neck.position.y = 1.9; bodyGroup.add(neck);
    
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 16), skinMat);
    head.position.y = 2.2; head.castShadow = true; headGroup.add(head);
    
    // Confident Face
    const eyeL = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.08), eyeMat);
    const eyeR = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.08), eyeMat);
    eyeL.position.set(-0.12, 2.25, 0.28); eyeR.position.set(0.12, 2.25, 0.28);
    eyeL.rotation.z = 0.1; eyeR.rotation.z = -0.1; // Confident slant
    headGroup.add(eyeL, eyeR);
    
    const pupilL = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.05), pupilMat);
    const pupilR = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.05), pupilMat);
    pupilL.position.set(-0.12, 2.25, 0.29); pupilR.position.set(0.12, 2.25, 0.29);
    headGroup.add(pupilL, pupilR);

    const browL = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.04), browMat);
    const browR = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.04), browMat);
    browL.position.set(-0.12, 2.35, 0.28); browR.position.set(0.12, 2.35, 0.28);
    browL.rotation.z = -0.2; browR.rotation.z = 0.2; // Determined look
    headGroup.add(browL, browR);

    // Stylish Cap
    const capBase = new THREE.Mesh(new THREE.SphereGeometry(0.31, 12, 12, 0, Math.PI * 2, 0, Math.PI / 2), capMat);
    capBase.position.y = 2.25; headGroup.add(capBase);
    const capBillGroup = new THREE.Group();
    capBillGroup.position.set(0, 2.35, 0.1);
    const capBill = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.3), capMat);
    capBill.position.z = 0.2; capBill.rotation.x = -0.1;
    capBillGroup.add(capBill);
    headGroup.add(capBillGroup);
    
    bodyGroup.add(headGroup);

    // 3. Backpack
    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, 0.25), backpackMat);
    backpack.position.set(0, 1.45, -0.3); bodyGroup.add(backpack);
    const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.8, 0.05), backpackMat);
    const strapR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.8, 0.05), backpackMat);
    strapL.position.set(-0.25, 1.45, -0.15); strapR.position.set(0.25, 1.45, -0.15);
    bodyGroup.add(strapL, strapR);

    // 4. Detailed Arms
    const createArm = (side) => {
        const armPivot = new THREE.Group();
        armPivot.position.set(side * 0.55, 1.75, 0);
        
        const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.08, 0.5), shirtMat);
        upperArm.position.y = -0.2;
        
        const armLowerGroup = new THREE.Group();
        armLowerGroup.position.y = -0.45;
        
        const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), skinMat);
        armLowerGroup.add(elbow);
        
        const lowerArm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.45), skinMat);
        lowerArm.position.y = -0.22;
        armLowerGroup.add(lowerArm);
        
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), skinMat);
        hand.position.y = -0.45; armLowerGroup.add(hand);
        
        armPivot.add(upperArm, armLowerGroup);
        return { armPivot, armLowerGroup };
    };
    const armL = createArm(-1); const armR = createArm(1);
    bodyGroup.add(armL.armPivot, armR.armPivot);

    // 5. Detailed Legs
    const createLeg = (side) => {
        const legPivot = new THREE.Group();
        legPivot.position.set(side * 0.22, 1.0, 0);
        
        const upperLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.12, 0.6), pantsMat);
        upperLeg.position.y = -0.3;
        
        const legLowerGroup = new THREE.Group();
        legLowerGroup.position.y = -0.6;
        
        const knee = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), pantsMat);
        legLowerGroup.add(knee);
        
        const lowerLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.09, 0.6), pantsMat);
        lowerLeg.position.y = -0.3;
        legLowerGroup.add(lowerLeg);
        
        const foot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.15, 0.45), shoeMat);
        foot.position.set(0, -0.6, 0.1);
        legLowerGroup.add(foot);
        
        legPivot.add(upperLeg, legLowerGroup);
        return { legPivot, legLowerGroup };
    };
    const legL = createLeg(-1); const legR = createLeg(1);
    bodyGroup.add(legL.legPivot, legR.legPivot);

    return { 
        group, bodyGroup, headGroup, 
        armL, armR, legL, legR, 
        eyeL, eyeR,
        capBillGroup, backpack 
    };
}
const playerData = createPremiumRunner();
const player = playerData.group;
scene.add(player);

// --- Environment Pieces ---
function createBuilding(isSkyline = false) {
    const h = isSkyline ? (40 + Math.random() * 80) : (20 + Math.random() * 30);
    const w = isSkyline ? (20 + Math.random() * 20) : (12 + Math.random() * 8);
    const d = isSkyline ? (20 + Math.random() * 20) : (12 + Math.random() * 8);
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), buildingMats[Math.floor(Math.random() * buildingMats.length)]);
    body.position.y = h / 2; body.castShadow = true; body.receiveShadow = true;
    group.add(body);
    
    // Windows with Emissive Glow
    const winGeo = new THREE.PlaneGeometry(1.2, 1.8);
    for (let y = 4; y < h - 4; y += 6) {
        for (let x = -w/2 + 2; x < w/2 - 2; x += 4) {
            const win = new THREE.Mesh(winGeo, glassMat);
            win.position.set(x, y, d/2 + 0.05); group.add(win);
            const win2 = new THREE.Mesh(winGeo, glassMat);
            win2.position.set(x, y, -d/2 - 0.05); win2.rotation.y = Math.PI; group.add(win2);
        }
    }

    // Animated Billboard
    if (!isSkyline && Math.random() > 0.6) {
        const bWidth = w * 0.8;
        const bHeight = 6;
        const bGroup = new THREE.Group();
        const bPlate = new THREE.Mesh(new THREE.PlaneGeometry(bWidth, bHeight), billboardMat);
        bPlate.position.set(0, h + bHeight/2, d/2 + 0.1);
        bGroup.add(bPlate);
        group.add(bGroup);
        group.userData.billboard = bPlate;
    }

    return group;
}

function createStationPlatform() {
    const group = new THREE.Group();
    // Platform Base
    const platform = new THREE.Mesh(new THREE.BoxGeometry(20, 1.5, 50), concreteMat);
    platform.position.y = 0.75; platform.receiveShadow = true;
    group.add(platform);
    
    // Pillars
    for(let z = -20; z <= 20; z += 10) {
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 10), metalMat);
        pillar.position.set(-8, 5.75, z); group.add(pillar);
        const pillar2 = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 10), metalMat);
        pillar2.position.set(8, 5.75, z); group.add(pillar2);
    }
    
    // Roof
    const roof = new THREE.Mesh(new THREE.BoxGeometry(22, 0.5, 50), metalMat);
    roof.position.y = 10.75; group.add(roof);
    
    return group;
}

function createNPC() {
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 1.2), npcMat);
    body.position.y = 0.6; group.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15), npcMat);
    head.position.y = 1.3; group.add(head);
    return group;
}

function createSignal() {
    const group = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 4), metalMat);
    pole.position.y = 2; group.add(pole);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.8, 0.4), metalMat);
    box.position.y = 3.8; group.add(box);
    const light = new THREE.Mesh(new THREE.CircleGeometry(0.15, 16), signalGreen);
    light.position.set(0, 3.8, 0.21); group.add(light);
    group.userData = { light, timer: 0 };
    signals.push(group);
    return group;
}

function createMetroTrain(side) {
    const group = new THREE.Group();
    const train = createTrain(); // Reuse existing train model logic
    group.add(train);
    group.position.set(side * 25, 0, -500); // Far back
    scene.add(group);
    backgroundTrains.push({ mesh: group, speed: 1.5 + Math.random() });
}

function createAnnouncementBoard() {
    const group = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 0.2), metalMat);
    group.add(frame);
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 1.8), boardMat);
    board.position.z = 0.11; group.add(board);
    return group;
}

// --- World Blocks (Environment Pooling) ---
const BLOCK_LENGTH = 150;
const TOTAL_BLOCKS = 6;
const worldBlocks = [];

function createWorldBlock(z) {
    const group = new THREE.Group();
    // Modern Road/Sidewalk
    const groundL = new THREE.Mesh(new THREE.PlaneGeometry(100, BLOCK_LENGTH), concreteMat);
    groundL.rotation.x = -Math.PI/2; groundL.position.set(-60, 0, 0); groundL.receiveShadow = true;
    const groundR = new THREE.Mesh(new THREE.PlaneGeometry(100, BLOCK_LENGTH), concreteMat);
    groundR.rotation.x = -Math.PI/2; groundR.position.set(60, 0, 0); groundR.receiveShadow = true;
    group.add(groundL, groundR);

    // Street Lamps
    for(let zOff = -BLOCK_LENGTH/2 + 25; zOff < BLOCK_LENGTH/2; zOff += 50) {
        // Left Pole
        const poleL = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.2, 12), metalMat);
        poleL.position.set(-15, 6, zOff);
        const headL = new THREE.Mesh(new THREE.BoxGeometry(2, 0.5, 1), whiteMat);
        headL.position.set(-14, 12, zOff);
        const lightL = new THREE.PointLight(0xffddaa, 1.5, 40);
        lightL.position.set(-14, 11.5, zOff);
        group.add(poleL, headL, lightL);
        
        // Right Pole
        const poleR = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.2, 12), metalMat);
        poleR.position.set(15, 6, zOff);
        const headR = new THREE.Mesh(new THREE.BoxGeometry(2, 0.5, 1), whiteMat);
        headR.position.set(14, 12, zOff);
        const lightR = new THREE.PointLight(0xffddaa, 1.5, 40);
        lightR.position.set(14, 11.5, zOff);
        group.add(poleR, headR, lightR);
    }

    // Overhead Neon Arches
    if (Math.random() > 0.4) {
        const arch = new THREE.Group();
        const colL = new THREE.Mesh(new THREE.BoxGeometry(1, 15, 1), metalMat); colL.position.set(-12, 7.5, 0); arch.add(colL);
        const colR = new THREE.Mesh(new THREE.BoxGeometry(1, 15, 1), metalMat); colR.position.set(12, 7.5, 0); arch.add(colR);
        const top = new THREE.Mesh(new THREE.BoxGeometry(25, 1, 1), metalMat); top.position.set(0, 15, 0); arch.add(top);
        
        // Emissive Neon Strip
        const neonColor = [0x00ffff, 0xff00ff, 0xffff00][Math.floor(Math.random() * 3)];
        const neonMat = new THREE.MeshBasicMaterial({color: neonColor});
        const neon = new THREE.Mesh(new THREE.BoxGeometry(23, 0.2, 1.1), neonMat);
        neon.position.set(0, 14.5, 0); arch.add(neon);
        
        // Arch light
        const archLight = new THREE.PointLight(neonColor, 2, 30);
        archLight.position.set(0, 14, 0); arch.add(archLight);
        
        arch.position.z = (Math.random() - 0.5) * BLOCK_LENGTH * 0.5;
        group.add(arch);
    }

    // Station Elements
    if (Math.random() > 0.7) {
        const platL = createStationPlatform(); platL.position.set(-18, 0, 0); group.add(platL);
        const platR = createStationPlatform(); platR.position.set(18, 0, 0); group.add(platR);
        
        // Add NPCs
        for(let i=0; i<2; i++) {
            const npc = createNPC(); npc.position.set(-18 + (Math.random()-0.5)*3, 1.5, (Math.random()-0.5)*40); group.add(npc);
            const npc2 = createNPC(); npc2.position.set(18 + (Math.random()-0.5)*3, 1.5, (Math.random()-0.5)*40); group.add(npc2);
        }
        
        // Announcement Board
        const board = createAnnouncementBoard(); board.position.set(0, 10, 0); group.add(board);
    }

    // Signals
    if (Math.random() > 0.8) {
        const sig = createSignal(); sig.position.set(-10, 0, 0); group.add(sig);
    }

    // Buildings & Skyline
    for(let i=0; i<3; i++) {
        const bL = createBuilding(); bL.position.set(-35 - Math.random()*15, 0, (Math.random()-0.5)*BLOCK_LENGTH*0.8); group.add(bL);
        const bR = createBuilding(); bR.position.set(35 + Math.random()*15, 0, (Math.random()-0.5)*BLOCK_LENGTH*0.8); group.add(bR);
        
        const skyL = createBuilding(true); skyL.position.set(-80 - Math.random()*40, 0, (Math.random()-0.5)*BLOCK_LENGTH*0.8); group.add(skyL);
        const skyR = createBuilding(true); skyR.position.set(80 + Math.random()*40, 0, (Math.random()-0.5)*BLOCK_LENGTH*0.8); group.add(skyR);
    }
    
    group.position.z = z;
    scene.add(group);
    worldBlocks.push(group);
}

function initEnvironment() {
    for(let i = 0; i < TOTAL_BLOCKS; i++) {
        createWorldBlock(-i * BLOCK_LENGTH);
    }
}
initEnvironment();

// --- Dynamic Environment Objects ---
function createCloud() {
    const cloud = new THREE.Group();
    const count = 3 + Math.floor(Math.random() * 4);
    for(let i=0; i<count; i++) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(2 + Math.random()*3, 8, 8), cloudMat);
        puff.position.set(Math.random()*5, Math.random()*2, Math.random()*5);
        cloud.add(puff);
    }
    cloud.position.set((Math.random()-0.5)*200, 40 + Math.random()*20, -500);
    scene.add(cloud);
    skyObjects.push({mesh: cloud, type: 'cloud', speed: 0.1 + Math.random()*0.2});
}

const rainCount = 600;
const rainGroup = new THREE.Group();
scene.add(rainGroup);
let isRaining = false;
function createRain() {
    const rainGeo = new THREE.CylinderGeometry(0.01, 0.01, 0.6, 3);
    const rainMat = new THREE.MeshBasicMaterial({color: 0x88ccff, transparent: true, opacity: 0.5});
    for(let i=0; i<rainCount; i++) {
        const drop = new THREE.Mesh(rainGeo, rainMat);
        drop.position.set((Math.random()-0.5)*150, Math.random()*50, (Math.random()-0.5)*200 - 50);
        rainGroup.add(drop);
    }
}
createRain();

// Removed legacy scenery spawning; now handled by initEnvironment() via WorldBlocks.

// --- Environment Constants ---
const RAIL_SEGMENT_LENGTH = 100;
const TOTAL_RAIL_SEGMENTS = 8;
const railSegments = [];

// ... rest of materials ...

// --- Railway Segments ---
function createRailSegment(z) {
    const segment = new THREE.Group();
    
    // Concrete Track Bed
    const bed = new THREE.Mesh(new THREE.BoxGeometry(16, 0.5, RAIL_SEGMENT_LENGTH), concreteMat);
    bed.position.y = -0.25; bed.receiveShadow = true; segment.add(bed);

    // Guardrails
    const railGeom = new THREE.BoxGeometry(0.4, 1.5, RAIL_SEGMENT_LENGTH);
    const gL = new THREE.Mesh(railGeom, metalMat); gL.position.set(-8, 0.75, 0);
    const gR = new THREE.Mesh(railGeom, metalMat); gR.position.set(8, 0.75, 0);
    segment.add(gL, gR);

    LANES.forEach(laneX => {
        // Detailed I-Beam Rails
        const createRail = (x) => {
            const r = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.4, RAIL_SEGMENT_LENGTH), railMat);
            r.position.set(x, 0.2, 0); r.castShadow = true; return r;
        };
        segment.add(createRail(laneX - 0.75), createRail(laneX + 0.75));

        // Sleepers
        for(let sz = -RAIL_SEGMENT_LENGTH/2 + 2; sz < RAIL_SEGMENT_LENGTH/2; sz += 4) {
            const s = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.15, 0.5), sleeperMat);
            s.position.set(laneX, 0.075, sz); s.receiveShadow = true; segment.add(s);
        }
    });

    segment.position.z = z;
    scene.add(segment);
    railSegments.push(segment);
}

function initRailway() {
    for(let i = 0; i < TOTAL_RAIL_SEGMENTS; i++) {
        createRailSegment(-i * RAIL_SEGMENT_LENGTH);
    }
}
initRailway();

// ... rest of sky life ...

// --- Sky Life ---
function spawnBird() {
    const bird = new THREE.Group();
    const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.2), new THREE.MeshBasicMaterial({color: 0x000000}));
    const wingR = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.2), new THREE.MeshBasicMaterial({color: 0x000000}));
    wingL.position.x = -0.25; wingR.position.x = 0.25;
    bird.add(wingL, wingR);
    bird.position.set((Math.random()-0.5)*100, 20 + Math.random()*15, -200 - Math.random()*100);
    scene.add(bird);
    skyObjects.push({mesh: bird, type: 'bird', speed: 0.5 + Math.random()});
}

function spawnPlane() {
    const plane = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 4), whiteMat);
    body.rotation.z = Math.PI/2; plane.add(body);
    const wings = new THREE.Mesh(new THREE.BoxGeometry(5, 0.1, 1), whiteMat);
    plane.add(wings);
    plane.position.set((Math.random()-0.5)*200, 50 + Math.random()*20, -500);
    scene.add(plane);
    skyObjects.push({mesh: plane, type: 'plane', speed: 1.5});
}

// --- Advanced Obstacles ---
function createTrain() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.5, 20), trainMat);
    body.position.y = 1.75; body.castShadow = true; g.add(body);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 20, 16, 1, false, Math.PI, Math.PI), trainMat);
    roof.rotation.x = Math.PI/2; roof.position.y = 3.5; roof.castShadow = true; g.add(roof);
    for(let z=-8; z<=8; z+=4) {
        const w = new THREE.Mesh(new THREE.BoxGeometry(3.3, 1, 1.5), glassMat);
        w.position.set(0, 2.5, z); g.add(w);
    }
    g.userData.hitbox = new THREE.Box3(new THREE.Vector3(-1.6, 0, -10), new THREE.Vector3(1.6, 4.0, 10));
    return g;
}

function createBarrier() {
    const g = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.5, 0.2), new THREE.MeshStandardMaterial({color: 0xffaa00}));
    board.position.y = 0.8; board.castShadow = true; g.add(board);
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.2, 0.2), metalMat);
    legL.position.set(-1.5, 0.6, 0); legL.castShadow = true; g.add(legL);
    const legR = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.2, 0.2), metalMat);
    legR.position.set(1.5, 0.6, 0); legR.castShadow = true; g.add(legR);
    g.userData.hitbox = new THREE.Box3(new THREE.Vector3(-1.8, 0, -0.1), new THREE.Vector3(1.8, 1.2, 0.1));
    return g; // Jumpable
}

function createHighBarrier() {
    const g = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.5, 0.2), new THREE.MeshStandardMaterial({color: 0xdd0000}));
    board.position.y = 2.5; board.castShadow = true; g.add(board);
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.5, 0.2), metalMat);
    legL.position.set(-1.5, 1.75, 0); legL.castShadow = true; g.add(legL);
    const legR = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.5, 0.2), metalMat);
    legR.position.set(1.5, 1.75, 0); legR.castShadow = true; g.add(legR);
    // Hitbox only for the top part for sliding under
    g.userData.hitbox = new THREE.Box3(new THREE.Vector3(-1.8, 1.75, -0.1), new THREE.Vector3(1.8, 3.5, 0.1));
    return g; // Duckable
}

function createCart() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(3, 1.5, 4), new THREE.MeshStandardMaterial({color: 0x33aa33}));
    body.position.y = 1; body.castShadow = true; g.add(body);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3), metalMat);
    handle.rotation.z = Math.PI/2; handle.position.set(0, 2, -1.8); g.add(handle);
    const light = new THREE.PointLight(0xff0000, 1, 10);
    light.position.set(0, 2, 2); g.add(light);
    g.userData.light = light; // For blinking
    g.userData.hitbox = new THREE.Box3(new THREE.Vector3(-1.5, 0, -2), new THREE.Vector3(1.5, 2.2, 2));
    return g; // Blocked
}

function createTrainObstacle(moving) {
    const g = createTrain();
    if (moving) {
        g.userData.speed = 0.5 + Math.random() * 0.5; // Moving towards player
        const light = new THREE.PointLight(0xffffff, 2, 30);
        light.position.set(0, 2, 10); g.add(light); // Headlight
    }
    return g;
}

function createTunnelPillar() {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1, 3.8), concreteMat);
    base.position.y = 0.5; base.castShadow = true; g.add(base);
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.8, 10, 8), concreteMat);
    pillar.position.y = 6; pillar.castShadow = true; g.add(pillar);
    g.userData.hitbox = new THREE.Box3(new THREE.Vector3(-1.9, 0, -1.9), new THREE.Vector3(1.9, 10, 1.9));
    return g; // Blocked completely
}

let lastEmptyLane = 1;
let nextWaveType = 0;
let nextIsMoving = false;

function spawnObstacle() {
    if (!gameStarted || isGameOver) return 50; // Default gap if not spawned
    
    const currentWaveType = nextWaveType;
    const currentIsMoving = nextIsMoving;
    
    // Decide what the NEXT wave will be
    nextWaveType = Math.random() > 0.4 ? 0 : 1;
    nextIsMoving = nextWaveType === 1 && Math.random() > 0.5;

    // Lane-aware spawning: ensure we don't force impossible jumps
    let possibleLanes = [lastEmptyLane];
    if (lastEmptyLane > 0) possibleLanes.push(lastEmptyLane - 1);
    if (lastEmptyLane < 2) possibleLanes.push(lastEmptyLane + 1);
    const emptyLane = possibleLanes[Math.floor(Math.random() * possibleLanes.length)];
    lastEmptyLane = emptyLane;
    
    // Proper timing intervals and prevent overlapping
    let requiredGap = 60;
    if (currentWaveType === 0 && nextIsMoving) {
        // Current is static, next is moving train. Needs huge gap so train doesn't catch up.
        requiredGap = 160 + Math.random() * 60;
    } else if (currentIsMoving) {
        // Current is moving train. Next won't catch up, but give player time to react.
        requiredGap = 120 + Math.random() * 40;
    } else {
        // Static to static
        requiredGap = 70 + Math.random() * 30;
    }

    // Fair difficulty scaling: gap decreases as game speeds up, but maintains a fair minimum
    const difficultyScale = Math.min(1.5, 1.0 + score / 2000);
    requiredGap = Math.max(50, requiredGap / difficultyScale);

    for (let i = 0; i < 3; i++) {
        if (i === emptyLane) {
            // Spawn Coins aligned in the safe lane
            if (Math.random() > 0.3) {
                for(let c=0; c<3; c++) {
                    const coin = new THREE.Mesh(sharedCoinGeo, coinMat);
                    coin.rotation.x = Math.PI / 2;
                    coin.position.set(LANES[i], 1, OBSTACLE_SPAWN_Z + (c * 4));
                    scene.add(coin);
                    coins.push(coin);
                }
            }
            continue; // Guarantee one safe lane
        }
        
        // 30% chance to leave another lane empty for easier difficulty early on
        if (Math.random() > (0.7 / difficultyScale)) continue; 
        
        let mesh;
        if (currentWaveType === 0) {
            // Static Wave
            const type = Math.random();
            if (type < 0.35) mesh = createBarrier();
            else if (type < 0.7) mesh = createHighBarrier();
            else if (type < 0.85) mesh = createCart();
            else mesh = createTunnelPillar();
        } else {
            // Train Wave
            mesh = createTrainObstacle(currentIsMoving);
        }
        
        // Strictly align all obstacles in this wave to the EXACT same Z coordinate
        mesh.position.set(LANES[i], 0, OBSTACLE_SPAWN_Z);
        scene.add(mesh);
        obstacles.push(mesh);
    }
    
    return requiredGap;
}

// --- Logic ---
function handleKeyDown(e) {
    if (!gameStarted || isGameOver) return;
    
    // Prevent scrolling for game keys
    const gameKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 's', 'a', 'd', ' '];
    if (gameKeys.includes(e.key)) e.preventDefault();

    // Prevent key repeat bugs
    if (e.repeat) return;

    initAudio();

    // Lane switching - Instant response
    if ((e.key === 'ArrowLeft' || e.key === 'a') && currentLane > 0) { 
        currentLane--; 
        playSound('step_concrete'); 
    }
    if ((e.key === 'ArrowRight' || e.key === 'd') && currentLane < 2) { 
        currentLane++; 
        playSound('step_concrete'); 
    }
    
    // Pass to FSM for complex actions (Jump, Slide)
    stateMachine.handleInput(e.key);
}

let lastSpawn = 0;
let lastSkySpawn = 0;

let animationId = null;
let lastTime = 0;
function animate(time) {
    animationId = requestAnimationFrame(animate);
    
    const delta = Math.min(clock.getDelta(), 0.1); // Cap delta to prevent huge skips
    const deltaScalar = delta * TARGET_FPS;

    if (gameStarted && !isGameOver) {
        // --- 1. World Time & Day/Night Cycle ---
        worldTime += 0.001 * deltaScalar;
        const cycleMod = worldTime % (Math.PI * 2);
        
        let skyColor, fogColor, ambientColor, hemiGround, lightIntensity, baseFogDensity;
        
        if (cycleMod < Math.PI * 0.4) {
            // Day
            skyColor = new THREE.Color(0x87CEEB);
            fogColor = new THREE.Color(0x87CEEB);
            ambientColor = new THREE.Color(0xffffff);
            hemiGround = new THREE.Color(0x444444);
            lightIntensity = 1.2;
            baseFogDensity = 0.002;
        } else if (cycleMod < Math.PI * 0.6) {
            // Sunset
            const t = (cycleMod - Math.PI * 0.4) / (Math.PI * 0.2);
            skyColor = new THREE.Color(0x87CEEB).lerp(new THREE.Color(0xff5522), t);
            fogColor = new THREE.Color(0x87CEEB).lerp(new THREE.Color(0xffaa55), t);
            ambientColor = new THREE.Color(0xffffff).lerp(new THREE.Color(0xffaa88), t);
            hemiGround = new THREE.Color(0x444444).lerp(new THREE.Color(0x221111), t);
            lightIntensity = 1.2 - 0.4 * t;
            baseFogDensity = 0.002 + 0.002 * t;
        } else if (cycleMod < Math.PI * 1.4) {
            // Night
            skyColor = new THREE.Color(0x050510);
            fogColor = new THREE.Color(0x050510);
            ambientColor = new THREE.Color(0x111122);
            hemiGround = new THREE.Color(0x221133);
            lightIntensity = 0.2;
            baseFogDensity = 0.006;
        } else if (cycleMod < Math.PI * 1.6) {
            // Sunrise
            const t = (cycleMod - Math.PI * 1.4) / (Math.PI * 0.2);
            skyColor = new THREE.Color(0x050510).lerp(new THREE.Color(0x87CEEB), t);
            fogColor = new THREE.Color(0x050510).lerp(new THREE.Color(0xffddaa), t);
            ambientColor = new THREE.Color(0x111122).lerp(new THREE.Color(0xffffff), t);
            hemiGround = new THREE.Color(0x221133).lerp(new THREE.Color(0x444444), t);
            lightIntensity = 0.2 + 1.0 * t;
            baseFogDensity = 0.006 - 0.004 * t;
        } else {
            // Back to Day
            skyColor = new THREE.Color(0x87CEEB);
            fogColor = new THREE.Color(0x87CEEB);
            ambientColor = new THREE.Color(0xffffff);
            hemiGround = new THREE.Color(0x444444);
            lightIntensity = 1.2;
            baseFogDensity = 0.002;
        }
        
        // Tunnel overrides
        if (Math.abs(score % 1000) < 100) {
            tunnelMode = true;
            scene.background.lerp(new THREE.Color(0x020205), 0.1 * deltaScalar);
            scene.fog.color.lerp(new THREE.Color(0x020205), 0.1 * deltaScalar);
            scene.fog.density = THREE.MathUtils.lerp(scene.fog.density, 0.015, 0.05 * deltaScalar);
            dirLight.intensity = THREE.MathUtils.lerp(dirLight.intensity, 0.1, 0.1 * deltaScalar);
        } else {
            tunnelMode = false;
            scene.background.lerp(skyColor, 0.1 * deltaScalar);
            scene.fog.color.lerp(fogColor, 0.1 * deltaScalar);
            ambientLight.color.lerp(ambientColor, 0.1 * deltaScalar);
            hemiLight.groundColor.lerp(hemiGround, 0.1 * deltaScalar);
            hemiLight.color.lerp(skyColor, 0.1 * deltaScalar);
            
            // Dynamic Rain & Storm
            isRaining = Math.sin(worldTime * 0.15) > 0.5; // Rain comes in bursts
            if (isRaining) {
                scene.fog.density = THREE.MathUtils.lerp(scene.fog.density, baseFogDensity + 0.005, 0.02 * deltaScalar); // Thicker fog in rain
                dirLight.intensity = THREE.MathUtils.lerp(dirLight.intensity, lightIntensity * 0.3, 0.05 * deltaScalar); // Darker in rain
            } else {
                scene.fog.density = THREE.MathUtils.lerp(scene.fog.density, baseFogDensity, 0.02 * deltaScalar);
                dirLight.intensity = THREE.MathUtils.lerp(dirLight.intensity, lightIntensity, 0.05 * deltaScalar);
            }
        }

        // --- 2. Game Speed Acceleration ---
        // Smooth logarithmic acceleration curve that settles naturally
        if (gameSpeed < MAX_RUN_SPEED) {
            gameSpeed += (MAX_RUN_SPEED - gameSpeed) * ACCELERATION * deltaScalar * 0.5;
        } else {
            gameSpeed += 0.00002 * deltaScalar; // Tiny constant creep
        }

        // --- 3. Advanced Player Physics & State ---
        const targetX = LANES[currentLane];
        const diffX = targetX - player.position.x;
        
        // Momentum-based lane switching with slight spring over-shoot
        const moveX = diffX * laneChangeSpeed * deltaScalar;
        playerVelocityX += (moveX - playerVelocityX) * 0.3 * deltaScalar; // Smooth velocity transition
        player.position.x += playerVelocityX;
        
        // Smooth Body Lean & Tilt for premium feel (reactive to velocity)
        const targetZRot = -playerVelocityX * 0.8;
        player.rotation.z += (targetZRot - player.rotation.z) * 0.4 * deltaScalar;
        player.rotation.y += (playerVelocityX * 0.3 - player.rotation.y) * 0.4 * deltaScalar;

        // FSM Update (Handles Jump, Gravity, Slide timing)
        stateMachine.update(delta, deltaScalar);

        // Visual Feedback (Squash/Stretch & Scaling)
        if (stateMachine.current === State.JUMPING || stateMachine.current === State.FALLING || stateMachine.current === State.CROUCHING) {
            squashStretch.y = 1 + Math.abs(playerYVel) * 0.04;
            squashStretch.xz = 1 / Math.sqrt(squashStretch.y);
        } else if (stateMachine.current === State.SLIDING) {
            player.scale.y += (SLIDE_SCALE_Y - player.scale.y) * 0.5 * deltaScalar;
            player.scale.x += (SLIDE_SCALE_XZ - player.scale.x) * 0.5 * deltaScalar;
            player.scale.z += (SLIDE_SCALE_XZ - player.scale.z) * 0.5 * deltaScalar;
            player.rotation.x = -0.3; // Lean forward into slide
        } else if (landTime > 0) {
            landTime -= delta;
            squashStretch.y += (1 - squashStretch.y) * 0.3 * deltaScalar;
            squashStretch.xz += (1 - squashStretch.xz) * 0.3 * deltaScalar;
        } else {
            player.scale.y += (1 - player.scale.y) * 0.3 * deltaScalar;
            player.scale.x += (1 - player.scale.x) * 0.3 * deltaScalar;
            player.scale.z += (1 - player.scale.z) * 0.3 * deltaScalar;
            player.rotation.x += (0 - player.rotation.x) * 0.3 * deltaScalar;
            if (Math.abs(1 - player.scale.y) < 0.01) player.scale.set(1, 1, 1);
            if (Math.abs(player.rotation.x) < 0.01) player.rotation.x = 0;
            squashStretch.y = 1; squashStretch.xz = 1;
        }

        if (stateMachine.current !== State.SLIDING) {
            player.scale.set(squashStretch.xz, squashStretch.y, squashStretch.xz);
        }

        // --- 4. Animation Blending ---
        const animSpeed = gameSpeed * 12; // slightly faster animation cycle
        const previousRunTime = runTime;
        runTime += delta * animSpeed;

        if (stateMachine.current === State.RUNNING || stateMachine.current === State.DEAD) { 
            const isLanding = landTime > 0;
            const landingBend = isLanding ? (landTime / 0.2) * 1.5 : 0; // Exaggerate landing bend
            const cycle = runTime;
            const swing = Math.sin(cycle) * 0.9;
            const lift = Math.abs(Math.cos(cycle * 0.5)) * 0.2; // Corrected lifting logic for running
            
            if (stateMachine.current === State.RUNNING && Math.sin(previousRunTime) > 0 && Math.sin(cycle) <= 0) {
                playSound(tunnelMode ? 'step_metal' : 'step_concrete');
                cameraShake += 0.05; // tiny procedural shake on footstep
            }

            // High-speed interpolation for buttery smooth state blending
            const blend = Math.min(1.0, 0.5 * deltaScalar);
            playerData.legL.legPivot.rotation.x += ((swing - landingBend) - playerData.legL.legPivot.rotation.x) * blend;
            playerData.legR.legPivot.rotation.x += ((-swing - landingBend) - playerData.legR.legPivot.rotation.x) * blend;
            
            const targetLowerL = (swing > 0 ? swing * 1.5 : 0.3) + landingBend;
            const targetLowerR = (swing < 0 ? -swing * 1.5 : 0.3) + landingBend;
            playerData.legL.legLowerGroup.rotation.x += (targetLowerL - playerData.legL.legLowerGroup.rotation.x) * blend;
            playerData.legR.legLowerGroup.rotation.x += (targetLowerR - playerData.legR.legLowerGroup.rotation.x) * blend;
            
            playerData.armL.armPivot.rotation.x += ((-swing * 0.8) - playerData.armL.armPivot.rotation.x) * blend;
            playerData.armR.armPivot.rotation.x += ((swing * 0.8) - playerData.armR.armPivot.rotation.x) * blend;
            playerData.armL.armLowerGroup.rotation.x += (-1.0 - playerData.armL.armLowerGroup.rotation.x) * blend;
            playerData.armR.armLowerGroup.rotation.x += (-1.0 - playerData.armR.armLowerGroup.rotation.x) * blend;
            
            playerData.bodyGroup.position.y += ((lift - (landingBend * 0.5)) - playerData.bodyGroup.position.y) * blend;
            playerData.headGroup.rotation.x += ((Math.sin(cycle * 2) * 0.05 + (landingBend * 0.4)) - playerData.headGroup.rotation.x) * blend;
            playerData.headGroup.position.y += ((lift * 0.5) - playerData.headGroup.position.y) * blend;
            
            playerData.capBillGroup.rotation.x = -0.1 + Math.sin(cycle * 4) * 0.1 - (gameSpeed * 0.2);
            playerData.backpack.rotation.x = Math.sin(cycle * 2) * 0.15;
            playerData.backpack.position.y = 1.45 + lift * 0.3;
        } else if (stateMachine.current === State.JUMPING || stateMachine.current === State.FALLING) {
            const blend = Math.min(1.0, 0.4 * deltaScalar); // Snappy pose interpolation
            playerData.legL.legPivot.rotation.x += (-1.2 - playerData.legL.legPivot.rotation.x) * blend;
            playerData.legR.legPivot.rotation.x += (-0.8 - playerData.legR.legPivot.rotation.x) * blend;
            playerData.armL.armPivot.rotation.x += (1.5 - playerData.armL.armPivot.rotation.x) * blend;
            playerData.armR.armPivot.rotation.x += (1.5 - playerData.armR.armPivot.rotation.x) * blend;
            playerData.legL.legLowerGroup.rotation.x += (1.5 - playerData.legL.legLowerGroup.rotation.x) * blend;
            playerData.legR.legLowerGroup.rotation.x += (1.2 - playerData.legR.legLowerGroup.rotation.x) * blend;
            playerData.bodyGroup.position.y += (0.2 - playerData.bodyGroup.position.y) * blend;
        } else if (stateMachine.current === State.SLIDING || stateMachine.current === State.CROUCHING) {
            const bend = 1.8;
            playerData.legL.legPivot.rotation.x += (-bend - playerData.legL.legPivot.rotation.x) * 0.3 * deltaScalar;
            playerData.legR.legPivot.rotation.x += (-bend - playerData.legR.legPivot.rotation.x) * 0.3 * deltaScalar;
            playerData.armL.armPivot.rotation.x += (1.8 - playerData.armL.armPivot.rotation.x) * 0.3 * deltaScalar;
            playerData.armR.armPivot.rotation.x += (1.8 - playerData.armR.armPivot.rotation.x) * 0.3 * deltaScalar;
            playerData.legL.legLowerGroup.rotation.x += (bend - playerData.legL.legLowerGroup.rotation.x) * 0.3 * deltaScalar;
            playerData.legR.legLowerGroup.rotation.x += (bend - playerData.legR.legLowerGroup.rotation.x) * 0.3 * deltaScalar;
            playerData.bodyGroup.position.y += (-0.4 - playerData.bodyGroup.position.y) * 0.3 * deltaScalar;
        }

        // --- 5. Cinematic Camera System & VFX ---
        const isAirborne = (stateMachine.current === State.JUMPING || stateMachine.current === State.FALLING || stateMachine.current === State.CROUCHING);
        const isSliding = (stateMachine.current === State.SLIDING);
        
        // Dynamic FOV Adjustment (Speed Warp + Airborne expansion)
        let targetFov = baseFov + (gameSpeed * 15);
        if (isAirborne) targetFov += 10;
        if (isSliding) targetFov -= 5; // Slight tunnel vision on slide
        camera.fov += (targetFov - camera.fov) * 0.1 * deltaScalar;
        camera.updateProjectionMatrix();

        // Procedural Camera Shake
        let shakeX = 0, shakeY = 0, shakeZ = 0;
        if (cameraShake > 0) {
            shakeX = (Math.random() - 0.5) * cameraShake;
            shakeY = (Math.random() - 0.5) * cameraShake;
            shakeZ = (Math.random() - 0.5) * cameraShake * 0.5;
            cameraShake *= Math.pow(0.8, deltaScalar);
            if (cameraShake < 0.01) cameraShake = 0;
        }

        // Camera Positioning Logic
        const bounce = (stateMachine.current === State.RUNNING) ? Math.abs(Math.sin(runTime)) * 0.25 : 0;
        
        // Smooth Follow X with Lag
        const targetCamX = player.position.x * 0.65; 
        
        // Dynamic Y Positioning (Crouch Dip & Jump Arc)
        let baseCamY = isSliding ? 4.5 : 7.0; 
        const targetCamY = baseCamY + (player.position.y * 0.5) + bounce; 
        
        // Camera Zoom/Distance (Z)
        let baseCamZ = isSliding ? 15 : 18;
        if (isAirborne) baseCamZ = 19; // Pull back slightly in air to show landing zone
        
        // Apply Transform with Independent Smoothing Axes
        camera.position.x += (targetCamX - camera.position.x) * 0.08 * deltaScalar + shakeX;
        camera.position.y += (targetCamY - camera.position.y) * 0.12 * deltaScalar + shakeY;
        
        if (!camera.userData.currentZ) camera.userData.currentZ = 18;
        camera.userData.currentZ += (baseCamZ - camera.userData.currentZ) * 0.05 * deltaScalar;
        camera.position.z = camera.userData.currentZ + shakeZ;
        
        // Dynamic Camera Roll & Pitch
        // Bank into turns based on actual velocity rather than raw position diff
        const targetCamZRot = -playerVelocityX * 0.15; 
        camera.rotation.z += (targetCamZRot - camera.rotation.z) * 0.1 * deltaScalar + shakeZ;
        
        // Smooth LookAt Target
        const lookTargetX = player.position.x * 0.3;
        const lookTargetY = isSliding ? 1.0 : (2.5 + player.position.y * 0.3 + bounce * 0.5);
        const lookTargetZ = -40; // Look far down the track
        
        if (!camera.userData.lookTarget) camera.userData.lookTarget = new THREE.Vector3(0, 2.5, -40);
        camera.userData.lookTarget.x += (lookTargetX - camera.userData.lookTarget.x) * 0.12 * deltaScalar;
        camera.userData.lookTarget.y += (lookTargetY - camera.userData.lookTarget.y) * 0.12 * deltaScalar;
        camera.userData.lookTarget.z = lookTargetZ;
        
        camera.lookAt(camera.userData.lookTarget);

        // VFX trail
        if (stateMachine.current === State.RUNNING && Math.random() > (1 - 0.5 * deltaScalar)) {
            vfxManager.spawn('dust',
                new THREE.Vector3(player.position.x + (Math.random()-0.5)*0.5, 0.1, player.position.z + 0.5),
                new THREE.Vector3(0, 0, 0),
                1.0
            );
        }

        // Coins & Collisions
        coins.forEach((c, i) => {
            c.position.z += gameSpeed * deltaScalar;
            c.rotation.z += 0.1 * deltaScalar;
            if(c.position.z > OBSTACLE_DESPAWN_Z) { scene.remove(c); coins.splice(i, 1); return; }
            const coinBox = new THREE.Box3().setFromObject(c);
            const collectionBox = playerHitbox.clone().expandByScalar(0.5);
            if(collectionBox.intersectsBox(coinBox)) {
                playSound('coin'); score += 10; scene.remove(c); coins.splice(i, 1);
                // Enhanced Collectible Burst
                for(let p=0; p<6; p++) {
                    const angle = (Math.PI * 2 / 6) * p;
                    vfxManager.spawn('glow',
                        new THREE.Vector3(c.position.x, c.position.y, c.position.z),
                        new THREE.Vector3(Math.cos(angle)*0.2 + (Math.random()-0.5)*0.1, Math.sin(angle)*0.2 + (Math.random()-0.5)*0.1, (Math.random()-0.5)*0.2),
                        1.0
                    );
                }
            }
        });

        // Speed streaks
        if (Math.random() > (1 - 0.2 * deltaScalar) && gameSpeed > 0.5) {
            vfxManager.spawn('streak',
                new THREE.Vector3((Math.random()-0.5)*40, Math.random()*20, -100),
                new THREE.Vector3(),
                1.0
            );
        }
        
        // Update all particles via Pool
        vfxManager.update(deltaScalar, gameSpeed);
        
        // Parallax Movement
        railSegments.forEach(s => {
            s.position.z += gameSpeed * deltaScalar;
            if (s.position.z > 100) s.position.z -= TOTAL_RAIL_SEGMENTS * RAIL_SEGMENT_LENGTH;
        });
        worldBlocks.forEach(b => {
            b.position.z += gameSpeed * 0.98 * deltaScalar;
            if (b.position.z > 150) b.position.z -= TOTAL_BLOCKS * BLOCK_LENGTH;
            b.traverse(node => {
                if (node.userData && node.userData.billboard) {
                    // Fast cyberpunk flicker
                    if (Math.random() > 0.9) node.userData.billboard.material.color.setHSL((time * 0.0001) % 1, 0.8, Math.random() > 0.5 ? 0.8 : 0.2);
                }
            });
        });
        
        if(Math.random() > (1 - 0.005 * deltaScalar)) createMetroTrain(Math.random() > 0.5 ? 1 : -1);
        backgroundTrains.forEach((t, i) => {
            t.mesh.position.z += (t.speed + gameSpeed) * deltaScalar;
            if(t.mesh.position.z > 200) { scene.remove(t.mesh); backgroundTrains.splice(i, 1); }
        });

        // Audio modulation
        let closestTrainZ = 1000;
        obstacles.forEach(o => { if (o.userData.speed) { const dist = Math.abs(o.position.z - player.position.z); if (dist < closestTrainZ) closestTrainZ = dist; } });
        backgroundTrains.forEach(t => { const dist = Math.abs(t.mesh.position.z - player.position.z); if (dist < closestTrainZ) closestTrainZ = dist; });
        if (trainRumbleGain) {
            let targetRumble = (closestTrainZ < 150) ? 1.0 - (closestTrainZ / 150) : 0;
            trainRumbleGain.gain.value += (targetRumble * 0.3 - trainRumbleGain.gain.value) * 0.1 * deltaScalar;
        }

        signals.forEach(s => {
            s.userData.timer += deltaScalar;
            s.rotation.z = Math.sin(time * 0.003 + s.position.z) * 0.05; // Gentle wind swinging
            if(Math.floor(s.userData.timer) % 60 === 0) s.userData.light.material = (Math.floor(s.userData.timer) % 120 === 0) ? signalGreen : signalRed;
        });

        // Collisions
        updatePlayerHitbox();
        obstacles.forEach((o, i) => { 
            o.position.z += gameSpeed * deltaScalar; 
            if (o.userData.speed) o.position.z += o.userData.speed * gameSpeed * deltaScalar;
            if(o.position.z > OBSTACLE_DESPAWN_Z) { scene.remove(o); obstacles.splice(i, 1); return; }

            const zDist = Math.abs(o.position.z - player.position.z);
            if (zDist < 12) {
                const oBox = o.userData.hitbox.clone().translate(o.position);
                if(playerHitbox.intersectsBox(oBox)) {
                    stateMachine.changeTo(State.DEAD);
                }
                // Proximity Sparks
                if (o.userData.speed && Math.abs(o.position.x - player.position.x) < 5 && Math.random() > (1 - 0.4 * deltaScalar)) {
                    vfxManager.spawn('spark',
                        new THREE.Vector3((player.position.x + o.position.x)/2, 0.5 + Math.random(), player.position.z + (Math.random()-0.5)*2),
                        new THREE.Vector3((Math.random()-0.5)*0.5, Math.random()*0.5, (Math.random()-0.5)*0.5),
                        0.5
                    );
                }
            }
            if (o.userData.light) o.userData.light.intensity = (Math.floor(time / 200) % 2 === 0) ? 1 : 0;
        });

        // Sky & Weather
        skyObjects.forEach((s, i) => {
            let pFactor = s.type === 'cloud' ? 0.05 : 0.3;
            s.mesh.position.z += ((gameSpeed * pFactor) + s.speed) * deltaScalar;
            if(s.type === 'bird') s.mesh.children.forEach(w => w.rotation.z = Math.sin(time*0.02)*0.5);
            if(s.mesh.position.z > 100) { scene.remove(s.mesh); skyObjects.splice(i, 1); }
        });
        if(Math.random() > (1 - 0.02 * deltaScalar)) createCloud();
        
        // Dynamic Rain
        isRaining = Math.sin(worldTime * 0.15) > 0.5; // Rain comes in bursts
        if (isRaining && !tunnelMode) {
            rainGroup.visible = true;
            concreteMat.roughness = 0.05; // Extra wet during rain
            rainGroup.children.forEach(drop => {
                drop.position.y -= 2.0 * deltaScalar;
                drop.position.z += (gameSpeed * 0.5) * deltaScalar;
                drop.rotation.x = -0.1;
                if (drop.position.y < 0) {
                    drop.position.y = 40 + Math.random() * 20;
                    drop.position.z = player.position.z - 100 - Math.random() * 100;
                    drop.position.x = (Math.random() - 0.5) * 150;
                }
            });
            
            // Lightning Flash
            if (Math.random() > 0.995) {
                lightningLight.intensity = 5 + Math.random() * 5;
                playSound('thunder');
            }
        } else {
            rainGroup.visible = false;
            concreteMat.roughness = 0.1; // Base wetness
        }
        
        lightningLight.intensity *= Math.pow(0.8, deltaScalar); // Fade out flash

        // Spawning Logic (Distance-based)
        worldDistance += gameSpeed * deltaScalar;
        if (worldDistance >= nextSpawnDistance) { 
            const gap = spawnObstacle(); 
            nextSpawnDistance = worldDistance + gap;
        }
        
        // Character Eye Blinking (Synchronous)
        blinkTimer -= delta;
        if (blinkTimer <= 0) {
            playerData.eyeL.scale.y = playerData.eyeR.scale.y = (blinkTimer > -0.1) ? 0.1 : 1.0;
            if (blinkTimer < -0.1) blinkTimer = 2 + Math.random() * 3; // Reset blink timer
        }

        score += gameSpeed * 0.2 * deltaScalar; 
        uiCallbacks.onScoreUpdate(Math.floor(score));
    }
    renderer.render(scene, camera);
}

export function startGame() {
    
    score = 0; 
    gameSpeed = 0; 
    currentLane = 1; 
    isGameOver = false; 
    gameStarted = true;
    player.position.set(LANES[currentLane], 0, 0); 
    landTime = 0;
    slideTime = 0;
    runTime = 0;
    squashStretch = { y: 1, xz: 1 };
    player.scale.set(1, 1, 1);
    player.rotation.set(0, 0, 0);
    playerYVel = 0;
    stateMachine.current = State.RUNNING; // Force reset state
    
    // Reset limbs
    playerData.bodyGroup.position.set(0, 0, 0);
    playerData.legL.legPivot.rotation.set(0, 0, 0);
    playerData.legR.legPivot.rotation.set(0, 0, 0);
    playerData.armL.armPivot.rotation.set(0, 0, 0);
    playerData.armR.armPivot.rotation.set(0, 0, 0);

    obstacles.forEach(o => scene.remove(o)); 
    obstacles.length = 0;
    coins.forEach(c => scene.remove(c));
    coins.length = 0;
    lastSpawn = performance.now();
}

function handleResize() { camera.aspect = window.innerWidth/window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); }