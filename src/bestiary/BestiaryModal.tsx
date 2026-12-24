import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { store } from "../store"
import type { Combatant, RollResult } from "../types"
import {
  abilityModifier,
  parseDiceExpression,
  rollParsed,
  type DiceRollResult,
} from "./dice"
import {
  exportBestiaryJson,
  loadAdditions,
  loadBestiary,
  loadCustom,
  mergeMonsters,
  saveAdditions,
  saveCustom,
} from "./storage"
import { MonsterCard } from "./MonsterCard"
import { MonsterEditor } from "./MonsterEditor"
import type { BestiaryTab, Monster } from "./types"
import "./bestiary.css"

const CR_OPTIONS = [
  "0",
  "1/8",
  "1/4",
  "1/2",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "11",
  "12",
  "13",
  "14",
  "15",
  "16",
  "17",
  "18",
  "19",
  "20",
  "21",
  "22",
  "23",
  "24",
  "25",
  "26",
  "27",
  "28",
  "29",
  "30",
]

function crNumericSafe(v: string): number {
  if (!v || v === "") return -Infinity
  if (v.includes("/")) {
    const [n, d] = v.split("/").map(Number)
    if (!isNaN(n) && !isNaN(d) && d !== 0) return n / d
  }
  const n = parseFloat(v)
  return isNaN(n) ? 0 : n
}

function emptyMonster(): Monster {
  return {
    id: "",
    name: "",
    nameRu: "",
    ac: 10,
    hp: 10,
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    cr: "1",
    crNumeric: 1,
  }
}

async function addMonsterToCombat(monster: Monster): Promise<string> {
  const snapshot = store.getSnapshot()
  const actor = snapshot.actor
  if (!snapshot.ready) throw new Error("Сначала откройте сцену.")
  if (!actor) throw new Error("Не удалось определить игрока.")

  const dexMod = abilityModifier(monster.abilities.dex)
  const natural = Math.floor(Math.random() * 20) + 1
  const total = natural + dexMod
  const rollResult: RollResult = {
    natural,
    total,
    sides: 20,
    mode: "normal",
  }

  let selectedTokenId: string | undefined
  try {
    const selection = (await OBR.player.getSelection()) ?? []
    const candidate = snapshot.items.find(
      item =>
        selection.includes(item.id) &&
        item.type === "IMAGE" &&
        (item.layer === "CHARACTER" || item.layer === "MOUNT") &&
        !snapshot.combatants.some(c => c.tokenId === item.id),
    )
    selectedTokenId = candidate?.id
  } catch {
    /* selection unavailable — add as manual */
  }

  const name = monster.nameRu || monster.name
  const combatant: Combatant = selectedTokenId
    ? {
        id: `token:${selectedTokenId}`,
        tokenId: selectedTokenId,
        name,
        ownerId: actor.id,
        initiative: total,
        bonus: dexMod,
        hp: monster.hp,
        maxHp: monster.hp,
        ac: monster.ac,
        faction: "npc",
        lastRoll: rollResult,
      }
    : {
        id: `manual:${crypto.randomUUID()}`,
        name,
        ownerId: actor.id,
        initiative: total,
        bonus: dexMod,
        hp: monster.hp,
        maxHp: monster.hp,
        ac: monster.ac,
        faction: "npc",
        lastRoll: rollResult,
      }

  await store.dispatch({ kind: "add", combatant })
  return selectedTokenId ? "привязан к токену" : "добавлен без токена"
}

export function BestiaryModal({ onClose }: { onClose: () => void }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [tab, setTab] = useState<BestiaryTab>("2024")
  const [monsters2024, setMonsters2024] = useState<Monster[]>([])
  const [monsters2014, setMonsters2014] = useState<Monster[]>([])
  const [custom, setCustom] = useState<Monster[]>(() => loadCustom())
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")

  const [query, setQuery] = useState("")
  const [crFrom, setCrFrom] = useState("0")
  const [crTo, setCrTo] = useState("30")

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [lastRoll, setLastRoll] = useState<DiceRollResult | null>(null)
  const [editing, setEditing] = useState<Monster | null>(null)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const [importInput, setImportInput] = useState<HTMLInputElement | null>(null)

  // Загрузка баз
  useEffect(() => {
    let alive = true
    setLoading(true)
    setLoadError("")
    Promise.all([loadBestiary("2024"), loadBestiary("2014")])
      .then(([m24, m14]) => {
        if (!alive) return
        setMonsters2024(m24)
        setMonsters2014(m14)
      })
      .catch(e => {
        if (alive) setLoadError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  // Escape для закрытия
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editing) setEditing(null)
        else onClose()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [editing, onClose])

  const currentList: Monster[] = useMemo(() => {
    if (tab === "custom") return custom
    return tab === "2024" ? monsters2024 : monsters2014
  }, [tab, custom, monsters2024, monsters2014])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const lo = crNumericSafe(crFrom)
    const hi = crNumericSafe(crTo)
    return currentList
      .filter(m => {
        if (!q) return true
        return (
          m.name.toLowerCase().includes(q) ||
          (m.nameRu ?? "").toLowerCase().includes(q)
        )
      })
      .filter(m => {
        const v = m.crNumeric
        return v >= lo && v <= hi
      })
      .sort((a, b) => a.crNumeric - b.crNumeric || a.name.localeCompare(b.name))
  }, [currentList, query, crFrom, crTo])

  const selected = filtered.find(m => m.id === selectedId) ?? null

  const handleRoll = (expr: string) => {
    const parsed = parseDiceExpression(expr)
    if (!parsed) {
      setError(`Не удалось распознать формулу: ${expr}`)
      return
    }
    setError("")
    setLastRoll(rollParsed(parsed))
  }

  const handleAdd = async (m: Monster) => {
    setError("")
    setStatus("")
    try {
      const msg = await addMonsterToCombat(m)
      setStatus(`«${m.nameRu || m.name}» ${msg}.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleCopy = (m: Monster) => {
    const copy: Monster = {
      ...m,
      id: `custom:${crypto.randomUUID()}`,
      source: `Копия: ${m.name}`,
    }
    const next = [...custom, copy]
    setCustom(next)
    saveCustom(next)
    setTab("custom")
    setSelectedId(copy.id)
    setStatus(`«${m.nameRu || m.name}» скопирован в «Свои мобы».`)
  }

  const handleSaveCustom = (m: Monster) => {
    const exists = custom.some(c => c.id === m.id)
    const next = exists
      ? custom.map(c => (c.id === m.id ? m : c))
      : [...custom, m]
    setCustom(next)
    saveCustom(next)
    setEditing(null)
    setTab("custom")
    setSelectedId(m.id)
    setStatus("Сохранено в «Свои мобы».")
  }

  const handleImport = async (file: File) => {
    setError("")
    setStatus("")
    try {
      const text = await file.text()
      const data = JSON.parse(text)
      const incoming: Monster[] | null = Array.isArray(data)
        ? data
        : Array.isArray(data?.monsters)
          ? data.monsters
          : null
      if (!incoming) throw new Error("JSON должен содержать массив monsters.")
      const valid = incoming.filter(
        m => m && typeof m.id === "string" && typeof m.name === "string",
      )
      if (!valid.length) throw new Error("В файле нет корректных монстров.")
      if (tab === "custom") {
        const next = mergeMonsters(custom, valid)
        setCustom(next)
        saveCustom(next)
      } else {
        const additions = loadAdditions(tab)
        const next = mergeMonsters(additions, valid)
        saveAdditions(tab, next)
        if (tab === "2024") setMonsters2024(prev => mergeMonsters(prev, valid))
        else setMonsters2014(prev => mergeMonsters(prev, valid))
      }
      setStatus(`Импортировано ${valid.length} монстр(ов).`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleExport = () => {
    setError("")
    const version = tab === "custom" ? "custom" : tab
    exportBestiaryJson(currentList, version)
    setStatus(`Экспортировано ${currentList.length} монстр(ов).`)
  }

  const available = snapshot.ready && !snapshot.loading

  return (
    <div
      className="bestiary-overlay"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="bestiary-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Бестиарий"
      >
        <header className="bestiary-head">
          <h2>Бестиарий</h2>
          <button type="button" className="quiet" onClick={onClose}>
            Закрыть ✕
          </button>
        </header>

        <div className="bestiary-tabs" role="tablist">
          {(["2024", "2014", "custom"] as const).map(t => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? "active" : ""}
              onClick={() => {
                setTab(t)
                setSelectedId(null)
              }}
            >
              {t === "2024"
                ? "5e 2024"
                : t === "2014"
                  ? "5e 2014"
                  : "Свои мобы"}
            </button>
          ))}
        </div>

        <div className="bestiary-toolbar">
          <input
            type="search"
            placeholder="Поиск по имени (RU / EN)…"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <label>
            ПО от{" "}
            <select value={crFrom} onChange={e => setCrFrom(e.target.value)}>
              <option value="">—</option>
              {CR_OPTIONS.map(v => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            до{" "}
            <select value={crTo} onChange={e => setCrTo(e.target.value)}>
              <option value="">—</option>
              {CR_OPTIONS.map(v => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => setEditing({ ...emptyMonster() })}
          >
            + Создать моба
          </button>
          <button type="button" onClick={() => importInput?.click()}>
            Импорт JSON
          </button>
          <input
            ref={setImportInput}
            type="file"
            accept="application/json,.json"
            style={{ display: "none" }}
            onChange={e => {
              const f = e.target.files?.[0]
              if (f) void handleImport(f)
              e.target.value = ""
            }}
          />
          <button type="button" onClick={handleExport}>
            Экспорт JSON
          </button>
        </div>

        {error && (
          <div
            className="bestiary-error"
            role="alert"
            style={{ padding: "8px 16px", color: "#ff8a8a" }}
          >
            {error}
          </div>
        )}
        {status && (
          <div
            className="bestiary-status"
            role="status"
            style={{ padding: "8px 16px", color: "#8ad6a0" }}
          >
            {status}
          </div>
        )}
        {loadError && (
          <div className="bestiary-empty">
            Ошибка загрузки базы: {loadError}
          </div>
        )}

        <div className="bestiary-body">
          {editing ? (
            <MonsterEditor
              initial={editing}
              onSave={handleSaveCustom}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <>
              <nav className="bestiary-list" aria-label="Список монстров">
                {loading && tab !== "custom" ? (
                  <div className="bestiary-empty">Загрузка…</div>
                ) : filtered.length === 0 ? (
                  <div className="bestiary-empty">
                    {tab === "custom"
                      ? "Пока нет своих мобов. Нажмите «+ Создать моба»."
                      : "Ничего не найдено."}
                  </div>
                ) : (
                  filtered.map(m => (
                    <button
                      key={m.id}
                      type="button"
                      className={`bestiary-list-item ${
                        m.id === selectedId ? "selected" : ""
                      }`}
                      onClick={() => setSelectedId(m.id)}
                    >
                      <div>
                        <strong>{m.nameRu || m.name}</strong>
                        {m.nameRu && m.name !== m.nameRu && (
                          <small> · {m.name}</small>
                        )}
                      </div>
                      <small>ПО {m.cr}</small>
                    </button>
                  ))
                )}
              </nav>
              <div className="bestiary-detail">
                {selected ? (
                  <MonsterCard
                    monster={selected}
                    onRoll={handleRoll}
                    onAdd={() => void handleAdd(selected)}
                    onCopy={() => handleCopy(selected)}
                    canAdd={available}
                  />
                ) : (
                  <div className="bestiary-empty">
                    Выберите монстра из списка слева.
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {lastRoll && (
          <div
            className={`bestiary-roll-bar ${lastRoll.isCrit ? "crit" : ""} ${
              lastRoll.isFail ? "fail" : ""
            }`}
          >
            <span className="roll-expr">{lastRoll.expression} =</span>
            <span className="roll-total">{lastRoll.total}</span>
            <span className="roll-detail">
              {lastRoll.terms
                .map(t => `${t.count}d${t.sides}: [${t.rolls.join(", ")}]`)
                .join(" + ")}
              {lastRoll.modifier !== 0
                ? ` ${lastRoll.modifier > 0 ? "+" : "−"} ${Math.abs(
                    lastRoll.modifier,
                  )}`
                : ""}
            </span>
            {lastRoll.isCrit && (
              <span className="roll-crit-badge">КРИТ 20</span>
            )}
            {lastRoll.isFail && (
              <span className="roll-fail-badge">ПРОВАЛ 1</span>
            )}
            <button
              type="button"
              className="quiet"
              onClick={() => setLastRoll(null)}
            >
              ✕
            </button>
          </div>
        )}
      </div>
    </div>
  )
}