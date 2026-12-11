// A Minecraft Bedrock addon, built as a real pack rather than generated prose.
//
// Bedrock packs are JSON plus a zip, which is why this is possible at all. The
// scope is deliberately one thing: a single custom item, in a behaviour pack and
// a matching resource pack with its own texture, packaged as a .mcaddon. That is
// the piece that is small enough to be correct. It is not a general addon
// generator, and it does not touch blocks, mobs or scripting.

import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { makeZip } from './zip.js';

// Deterministic UUIDs: the same item name always produces the same pack, so
// importing a new build updates the pack instead of piling up duplicates.
function uuidFor(seed) {
  const hex = createHash('sha1').update(seed).digest('hex');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32Of(body), 0);
  return Buffer.concat([length, body, crc]);
}

// Small CRC32 for PNG chunks, kept local so this file has no other dependency.
function crc32Of(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ -1) >>> 0;
}

// One PNG writer for every texture in this file: 8-bit RGBA, no dependencies.
function png(pixels, size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(pixels, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// A 16x16 blade: dark handle, bright edge, transparent elsewhere. Hand-made
// pixels rather than a generated image, so the texture is always valid.
export function bladeTexture() {
  const size = 16;
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  const set = (x, y, [r, g, b, a]) => {
    const row = y * (size * 4 + 1);
    const at = row + 1 + x * 4;
    pixels[at] = r;
    pixels[at + 1] = g;
    pixels[at + 2] = b;
    pixels[at + 3] = a;
  };
  for (let y = 0; y < size; y += 1) pixels[y * (size * 4 + 1)] = 0; // filter byte
  const steel = [200, 208, 220, 255];
  const edge = [245, 248, 255, 255];
  const grip = [92, 64, 40, 255];
  const guard = [212, 175, 55, 255];
  for (let i = 0; i < 11; i += 1) {
    set(3 + i, 12 - i, steel);
    set(4 + i, 12 - i, edge);
  }
  for (let i = 0; i < 3; i += 1) set(2 + i, 13 - i, guard);
  for (let i = 0; i < 3; i += 1) set(1, 14 - i, grip);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(pixels, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const slug = (value) =>
  String(value || 'kin_blade')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24) || 'kin_blade';

// The three item types we ship. One item per pack, fixed components: this is a
// small, correct generator, not a general addon maker.
export const ITEM_KINDS = {
  sword: { label: 'سيف', group: 'itemGroup.name.sword', texture: 'blade', damage: 9, durability: 500 },
  pickaxe: { label: 'فاس', group: 'itemGroup.name.pickaxe', texture: 'pick', damage: 5, durability: 400 },
  food: { label: 'أكل', group: 'itemGroup.name.miscFood', texture: 'food', nutrition: 6, saturation: 0.6 },
};

export function kindFromText(text) {
  const raw = String(text || '').trim().toLowerCase();
  if (!raw) return 'sword';
  if (/فاس|بيك|pick/.test(raw)) return 'pickaxe';
  if (/اكل|طعام|food|فود/.test(raw)) return 'food';
  return 'sword';
}

// A 16x16 pick head and a 16x16 loaf, drawn the same hand-made way, so every
// kind has a texture that is valid by construction.
function textureFromRows(rows, palette) {
  const size = 16;
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    pixels[y * (size * 4 + 1)] = 0;
    const row = rows[y] || '';
    for (let x = 0; x < size; x += 1) {
      const ink = palette[row[x] || '.'];
      if (!ink) continue;
      const at = y * (size * 4 + 1) + 1 + x * 4;
      pixels[at] = ink[0];
      pixels[at + 1] = ink[1];
      pixels[at + 2] = ink[2];
      pixels[at + 3] = ink[3];
    }
  }
  return png(pixels, size);
}

const PICK_ROWS = [
  '................',
  '.....wwwwww.....',
  '....wSSSSSSw....',
  '...wSSSSSSSSw...',
  '...wSS....SSw...',
  '....w..hh..w....',
  '.......hh.......',
  '.......hh.......',
  '.......hh.......',
  '.......hh.......',
  '.......hh.......',
  '.......hh.......',
  '.......hh.......',
  '.......hh.......',
  '.......hh.......',
  '................',
];

const FOOD_ROWS = [
  '................',
  '................',
  '.....bbbbbb.....',
  '....bBBBBBBb....',
  '...bBBBBBBBBb...',
  '..bBBBBBBBBBBb..',
  '..bBBBBBBBBBBb..',
  '..bBBBBBBBBBBb..',
  '..bBBBBBBBBBBb..',
  '...bBBBBBBBBb...',
  '....bbbbbbbb....',
  '................',
  '................',
  '................',
  '................',
  '................',
];

const PICK_PALETTE = {
  w: [90, 70, 50, 255],
  S: [200, 208, 220, 255],
  h: [120, 90, 60, 255],
};
const FOOD_PALETTE = { b: [150, 100, 45, 255], B: [205, 150, 80, 255] };

export function pickTexture() {
  return textureFromRows(PICK_ROWS, PICK_PALETTE);
}

export function foodTexture() {
  return textureFromRows(FOOD_ROWS, FOOD_PALETTE);
}

// The pack icon Minecraft shows in the packs list: a gold square with a dark
// K, small enough to write by hand.
export function packIcon() {
  const size = 16;
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  const gold = [212, 175, 55, 255];
  const ink = [20, 22, 28, 255];
  const k = [
    'X.....X',
    'X....X.',
    'X...X..',
    'X..X...',
    'X.XX...',
    'X..X...',
    'X...X..',
  ];
  for (let y = 0; y < size; y += 1) {
    pixels[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      const at = y * (size * 4 + 1) + 1 + x * 4;
      const inkPixel = y >= 4 && y < 11 && k[y - 4][x - 4] === 'X';
      const colour = inkPixel ? ink : gold;
      pixels[at] = colour[0];
      pixels[at + 1] = colour[1];
      pixels[at + 2] = colour[2];
      pixels[at + 3] = colour[3];
    }
  }
  return png(pixels, size);
}

export function itemTextureFor(kind) {
  if (kind === 'pick') return pickTexture();
  if (kind === 'food') return foodTexture();
  return bladeTexture();
}

export function buildBladeAddon({ name = 'KIN TON Blade', damage = 9, durability = 500 } = {}) {
  return buildItemAddon({ kind: 'sword', name, damage, durability });
}

export function buildItemAddon({ kind = 'sword', name = '', damage = null, durability = null } = {}) {
  const spec = ITEM_KINDS[kind] || ITEM_KINDS.sword;
  const itemName = String(name || `KIN TON ${kind}`).slice(0, 40);
  const id = slug(itemName);
  const identifier = `kinton:${id}`;
  const bpManifest = {
    format_version: 2,
    header: {
      name: itemName,
      description: `KIN TON addon: one custom item (${kind}).`,
      uuid: uuidFor(`bp:${identifier}`),
      version: [1, 0, 0],
      min_engine_version: [1, 20, 50],
    },
    modules: [{ type: 'data', uuid: uuidFor(`bp-mod:${identifier}`), version: [1, 0, 0] }],
  };
  const item = {
    format_version: '1.20.50',
    'minecraft:item': {
      description: {
        identifier,
        menu_category: { category: kind === 'food' ? 'nature' : 'equipment', group: spec.group },
      },
      components: {
        'minecraft:icon': { texture: id },
        'minecraft:display_name': { value: itemName },
        ...(kind === 'food'
          ? {
              'minecraft:food': { nutrition: spec.nutrition, saturation_modifier: spec.saturation },
              'minecraft:use_duration': 32,
              'minecraft:max_stack_size': 16,
            }
          : {
              'minecraft:max_stack_size': 1,
              'minecraft:hand_equipped': true,
              'minecraft:durability': { max_durability: durability ?? spec.durability },
              'minecraft:damage': damage ?? spec.damage,
            }),
      },
    },
  };
  const rpManifest = {
    format_version: 2,
    header: {
      name: `${itemName} textures`,
      description: 'KIN TON addon textures.',
      uuid: uuidFor(`rp:${identifier}`),
      version: [1, 0, 0],
      min_engine_version: [1, 20, 50],
    },
    modules: [{ type: 'resources', uuid: uuidFor(`rp-mod:${identifier}`), version: [1, 0, 0] }],
  };
  const itemTexture = {
    resource_pack_name: 'kin_ton',
    texture_name: 'atlas.items',
    texture_data: { [id]: { textures: `textures/items/${id}` } },
  };

  const files = [
    { name: 'KIN_TON_BP/manifest.json', data: JSON.stringify(bpManifest, null, 2) },
    { name: `KIN_TON_BP/items/${id}.json`, data: JSON.stringify(item, null, 2) },
    { name: 'KIN_TON_RP/manifest.json', data: JSON.stringify(rpManifest, null, 2) },
    { name: 'KIN_TON_RP/textures/item_texture.json', data: JSON.stringify(itemTexture, null, 2) },
    { name: `KIN_TON_RP/textures/items/${id}.png`, data: itemTextureFor(spec.texture) },
    { name: 'KIN_TON_RP/pack_icon.png', data: packIcon() },
    { name: 'KIN_TON_BP/pack_icon.png', data: packIcon() },
    { name: 'KIN_TON_RP/texts/en_US.lang', data: `item.${identifier}.name=${itemName}\n` },
  ];
  return { buffer: makeZip(files), fileName: `${id}.mcaddon`, identifier, files };
}
