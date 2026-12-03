import * as jpeg from 'jpeg-js'

/**
 * Read mute state and volume from a rendered key display.
 *
 * The panel API has no mute or volume field. It does draw a red crossed
 * speaker in the top-right of a muted key and a bright volume bar across the
 * lower third, and it pushes a fresh JPEG of each keybank display whenever a
 * key's rendering changes. Same method and thresholds as the Companion module.
 *
 * Frame layout: uint8 panelId | uint8 displayId | uint16 mimeLen | mime | JPEG.
 * Displays 0 and 1 are keybanks; display 2 is the centre screen.
 */

const GRID_COLS = 8
/** Key cells are a fixed height; rows per display follow the frame height (2 on a master, 1 on an expansion panel). */
const KEY_CELL_HEIGHT = 130
const MUTE_RED_THRESHOLD = 0.02
const VOLUME_BAR_TOP = 0.66
const VOLUME_BAR_BOTTOM = 0.74
const VOLUME_BAR_BRIGHT = 90

export interface DecodedKey {
	/** 0-based key id on its panel. */
	keyId: number
	muted: boolean
	/** 0..1, or undefined when the key draws no bar (unassigned). */
	volume: number | undefined
}

export interface DecodedFrame {
	subPanel: number
	displayId: number
	keys: DecodedKey[]
}

type Image = jpeg.RawImageData<Uint8Array>

export function decodeDisplayFrame(buf: Buffer): DecodedFrame | undefined {
	if (buf.length < 6) return undefined
	const subPanel = buf.readUInt8(0)
	const displayId = buf.readUInt8(1)
	const mimeLen = buf.readUInt16BE(2)
	if (buf.length < 4 + mimeLen) return undefined
	const mime = buf.subarray(4, 4 + mimeLen).toString('ascii')
	if (!mime.includes('jp')) return undefined
	if (displayId !== 0 && displayId !== 1) return undefined
	let img: Image
	try {
		img = jpeg.decode(buf.subarray(4 + mimeLen), { useTArray: true })
	} catch {
		return undefined
	}
	const rows = Math.max(1, Math.round(img.height / KEY_CELL_HEIGHT))
	const cw = img.width / GRID_COLS
	const ch = img.height / rows
	const baseKey = displayId * GRID_COLS * rows
	const keys: DecodedKey[] = []
	for (let row = 0; row < rows; row++) {
		for (let col = 0; col < GRID_COLS; col++) {
			const x0 = col * cw
			const y0 = row * ch
			const red = redFraction(
				img,
				Math.floor(x0 + cw * 0.72),
				Math.floor(y0 + ch * 0.02),
				Math.floor(x0 + cw * 0.99),
				Math.floor(y0 + ch * 0.3),
			)
			keys.push({
				keyId: baseKey + row * GRID_COLS + col,
				muted: red > MUTE_RED_THRESHOLD,
				volume: barFraction(img, x0, y0, cw, ch),
			})
		}
	}
	return { subPanel, displayId, keys }
}

function redFraction(img: Image, xs: number, ys: number, xe: number, ye: number): number {
	let hits = 0
	let total = 0
	for (let y = Math.max(0, ys); y < Math.min(img.height, ye); y++) {
		for (let x = Math.max(0, xs); x < Math.min(img.width, xe); x++) {
			const o = (y * img.width + x) * 4
			const r = img.data[o]
			total++
			if (r > 140 && r - img.data[o + 1] > 60 && r - img.data[o + 2] > 40) hits++
		}
	}
	return total > 0 ? hits / total : 0
}

function barFraction(img: Image, cellX: number, cellY: number, cellW: number, cellH: number): number | undefined {
	const y1 = Math.max(0, Math.floor(cellY + cellH * VOLUME_BAR_TOP))
	const y2 = Math.min(img.height, Math.floor(cellY + cellH * VOLUME_BAR_BOTTOM))
	const x1 = Math.max(0, Math.floor(cellX + cellW * 0.05))
	const x2 = Math.min(img.width, Math.floor(cellX + cellW * 0.97))
	let rightmost = -1
	for (let x = x1; x < x2; x++) {
		for (let y = y1; y < y2; y++) {
			const o = (y * img.width + x) * 4
			if ((img.data[o] + img.data[o + 1] + img.data[o + 2]) / 3 > VOLUME_BAR_BRIGHT) {
				rightmost = x
				break
			}
		}
	}
	return rightmost < 0 ? undefined : (rightmost - cellX) / cellW
}
