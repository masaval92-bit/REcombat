import type { BestiaryFile, Monster } from "./types"

const KEYS = {
  custom: "recombat-bestiary-custom",
  additions2024: "recombat-bestiary-additions-2024",
  additions2014: "recombat-bestiary-additions-2014",
} as const

export function isMonster(value: unknown): value is Monster {
  if (!value || typeof value !== "object") return false
  const m = value as Record<string, unknown>
  return (
    typeof m.id === "string" &&
    typeof m.name === "string" &&
    typeof m.ac === "number" &&
    typeof m.hp === "number" &&
    typeof m.cr === "string" &&
    typeof m.crNumeric === "number" &&
    !!m.abilities &&
    typeof m.abilities === "object"
  )
}

function readList(key: string): Monster[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter(isMonster)
    if (parsed && Array.isArray(parsed.monsters))
      return parsed.monsters.filter(isMonster)
    return []
  } catch {
    return []
  }
}

function writeList(key: string, monsters: Monster[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(monsters))
  } catch {
    /* quota / private mode — silently ignore */
  }
}

export const loadCustom = (): Monster[] => readList(KEYS.custom)
export const saveCustom = (m: Monster[]): void => writeList(KEYS.custom, m)

export const loadAdditions = (tab: "2024" | "2014"): Monster[] =>
  readList(tab === "2024" ? KEYS.additions2024 : KEYS.additions2014)
export const saveAdditions = (tab: "2024" | "2014", m: Monster[]): void =>
  writeList(tab === "2024" ? KEYS.additions2024 : KEYS.additions2014, m)

async function fetchBase(tab: "2024" | "2014"): Promise<Monster[]> {
  const url = new URL(`data/bestiary-${tab}.json`, document.baseURI).href
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Не удалось загрузить базу ${tab}: ${res.status}`)
  const data: BestiaryFile = await res.json()
  if (!data || !Array.isArray(data.monsters)) return []
  return data.monsters.filter(isMonster)
}

const baseCache: Partial<Record<"2024" | "2014", Monster[]>> = {}

export async function loadBestiary(
  tab: "2024" | "2014",
): Promise<Monster[]> {
  if (!baseCache[tab]) {
    baseCache[tab] = await fetchBase(tab)
  }
  return [...baseCache[tab]!, ...loadAdditions(tab)]
}

export function mergeMonsters(existing: Monster[], incoming: Monster[]): Monster[] {
  const map = new Map(existing.map(m => [m.id, m]))
  for (const m of incoming) map.set(m.id, m)
  return Array.from(map.values())
}

export function exportBestiaryJson(monsters: Monster[], version: string): void {
  const data: BestiaryFile = { version, monsters }
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `bestiary-${version}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}