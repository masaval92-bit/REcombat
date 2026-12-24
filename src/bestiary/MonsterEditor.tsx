import { useState } from "react"
import { parseCRToNumeric } from "./dice"
import type { AbilityScores, Monster, MonsterAction } from "./types"

const EMPTY: Monster = {
  id: "",
  name: "",
  nameRu: "",
  size: "",
  sizeRu: "",
  type: "",
  typeRu: "",
  alignment: "",
  alignmentRu: "",
  ac: 10,
  hp: 10,
  hitDice: "",
  speed: "30 фт.",
  speedRu: "30 фт.",
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  cr: "1",
  crNumeric: 1,
  traits: [],
  actions: [],
}

function newAction(): MonsterAction {
  return { name: "", nameRu: "", description: "", descriptionRu: "" }
}

export function MonsterEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial?: Monster
  onSave: (m: Monster) => void
  onCancel: () => void
}) {
  const [m, setM] = useState<Monster>(() => ({
    ...EMPTY,
    ...(initial ?? {}),
    abilities: { ...EMPTY.abilities, ...(initial?.abilities ?? {}) },
    traits: initial?.traits ? initial.traits.map(t => ({ ...t })) : [],
    actions: initial?.actions ? initial.actions.map(a => ({ ...a })) : [],
  }))
  const [crDraft, setCrDraft] = useState(m.cr)

  const patch = (p: Partial<Monster>) => setM(old => ({ ...old, ...p }))
  const patchAbility = (key: keyof AbilityScores, value: number) =>
    setM(old => ({ ...old, abilities: { ...old.abilities, [key]: value } }))

  const setList = (
    field: "traits" | "actions",
    index: number,
    patchValue: Partial<MonsterAction>,
  ) =>
    setM(old => {
      const list = old[field] ? [...old[field]!] : []
      list[index] = { ...list[index], ...patchValue }
      return { ...old, [field]: list }
    })

  const addToList = (field: "traits" | "actions") =>
    setM(old => ({ ...old, [field]: [...(old[field] ?? []), newAction()] }))

  const removeFromList = (field: "traits" | "actions", index: number) =>
    setM(old => ({
      ...old,
      [field]: (old[field] ?? []).filter((_, i) => i !== index),
    }))

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!m.name.trim()) return
    const cr = crDraft.trim() || "0"
    const saved: Monster = {
      ...m,
      id: m.id || `custom:${crypto.randomUUID()}`,
      name: m.name.trim(),
      nameRu: m.nameRu?.trim() || undefined,
      cr,
      crNumeric: parseCRToNumeric(cr),
      traits: m.traits?.filter(t => t.name.trim() || t.description.trim()),
      actions: m.actions?.filter(a => a.name.trim() || a.description.trim()),
    }
    onSave(saved)
  }

  return (
    <form className="bestiary-editor" onSubmit={submit}>
      <h3>{initial?.id ? "Редактировать моба" : "Создать моба"}</h3>

      <div className="bestiary-editor-grid">
        <label>
          Имя (EN)
          <input
            value={m.name}
            onChange={e => patch({ name: e.target.value })}
            required
          />
        </label>
        <label>
          Имя (RU)
          <input
            value={m.nameRu ?? ""}
            onChange={e => patch({ nameRu: e.target.value })}
          />
        </label>
        <label>
          Размер
          <input
            value={m.size ?? ""}
            onChange={e => patch({ size: e.target.value })}
            placeholder="Small"
          />
        </label>
        <label>
          Размер (RU)
          <input
            value={m.sizeRu ?? ""}
            onChange={e => patch({ sizeRu: e.target.value })}
            placeholder="Маленький"
          />
        </label>
        <label>
          Тип
          <input
            value={m.type ?? ""}
            onChange={e => patch({ type: e.target.value })}
            placeholder="humanoid"
          />
        </label>
        <label>
          Тип (RU)
          <input
            value={m.typeRu ?? ""}
            onChange={e => patch({ typeRu: e.target.value })}
            placeholder="гуманоид"
          />
        </label>
        <label>
          Мировоззрение
          <input
            value={m.alignment ?? ""}
            onChange={e => patch({ alignment: e.target.value })}
          />
        </label>
        <label>
          Мировоззрение (RU)
          <input
            value={m.alignmentRu ?? ""}
            onChange={e => patch({ alignmentRu: e.target.value })}
          />
        </label>
        <label>
          КЗ
          <input
            type="number"
            value={m.ac}
            onChange={e => patch({ ac: Number(e.target.value) })}
          />
        </label>
        <label>
          ХП
          <input
            type="number"
            value={m.hp}
            onChange={e => patch({ hp: Number(e.target.value) })}
          />
        </label>
        <label>
          Кость хитов
          <input
            value={m.hitDice ?? ""}
            onChange={e => patch({ hitDice: e.target.value })}
            placeholder="2d6+2"
          />
        </label>
        <label>
          Скорость
          <input
            value={m.speedRu ?? m.speed ?? ""}
            onChange={e => patch({ speedRu: e.target.value })}
          />
        </label>
        <label>
          ПО / CR
          <input
            value={crDraft}
            onChange={e => setCrDraft(e.target.value)}
            placeholder="1/4"
          />
        </label>
      </div>

      <fieldset className="bestiary-editor-abilities">
        <legend>Характеристики</legend>
        {(["str", "dex", "con", "int", "wis", "cha"] as const).map(key => (
          <label key={key}>
            {key.toUpperCase()}
            <input
              type="number"
              value={m.abilities[key]}
              onChange={e => patchAbility(key, Number(e.target.value))}
            />
          </label>
        ))}
      </fieldset>

      {(["traits", "actions"] as const).map(field => (
        <fieldset key={field} className="bestiary-editor-list">
          <legend>{field === "traits" ? "Особенности" : "Действия"}</legend>
          {(m[field] ?? []).map((item, i) => (
            <div key={i} className="bestiary-editor-row">
              <input
                placeholder="Название"
                value={item.nameRu || item.name}
                onChange={e =>
                  setList(field, i, { name: e.target.value, nameRu: e.target.value })
                }
              />
              <textarea
                placeholder="Описание (можно с формулами вроде 1к8 + 3 и +5 к попаданию)"
                value={item.descriptionRu || item.description}
                onChange={e =>
                  setList(field, i, {
                    description: e.target.value,
                    descriptionRu: e.target.value,
                  })
                }
                rows={2}
              />
              <button
                type="button"
                className="quiet"
                onClick={() => removeFromList(field, i)}
              >
                Удалить
              </button>
            </div>
          ))}
          <button type="button" onClick={() => addToList(field)}>
            + Добавить {field === "traits" ? "особенность" : "действие"}
          </button>
        </fieldset>
      ))}

      <div className="bestiary-editor-actions">
        <button type="submit" className="primary">
          Сохранить
        </button>
        <button type="button" className="quiet" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  )
}