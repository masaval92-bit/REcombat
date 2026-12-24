import React from "react"
import {
  abilityModifier,
  formatModifier,
} from "./dice"
import type { AbilityScores, Monster, MonsterAction } from "./types"

const ABILITY_LABELS: Array<{ key: keyof AbilityScores; label: string }> = [
  { key: "str", label: "СИЛ" },
  { key: "dex", label: "ЛОВ" },
  { key: "con", label: "ТЕЛ" },
  { key: "int", label: "ИНТ" },
  { key: "wis", label: "МДР" },
  { key: "cha", label: "ХАР" },
]

const ru = (m: Monster) => ({
  name: m.nameRu || m.name,
  size: m.sizeRu || m.size || "",
  type: m.typeRu || m.type || "",
  alignment: m.alignmentRu || m.alignment || "",
  speed: m.speedRu || m.speed || "",
  senses: m.sensesRu || m.senses || "",
  languages: m.languagesRu || m.languages || "",
})

function abilityMod(score: number) {
  const mod = abilityModifier(score)
  return formatModifier(mod)
}

/** Находит в тексте формулы бросков и делает их кликабельными. */
function RollableText({
  text,
  onRoll,
}: {
  text: string
  onRoll: (expr: string) => void
}) {
  const parts: React.ReactNode[] = []
  let last = 0
  // Атака: "+4 к попаданию" / "+4 to hit"
  // Урон: "1к6 + 2" / "1d6+2" / "2к6"
  const re =
    /(?:([+-]\s*\d+)\s*(?:к попаданию|to hit))|(?:(\d+)\s*[кdК]\s*(\d+)(?:\s*([+-])\s*(\d+))?)/gi

  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    const [full, attackBonus, diceCount, diceSides, modSign, modValue] = match
    if (attackBonus) {
      const expr = attackBonus.replace(/\s+/g, "")
      parts.push(
        <button
          key={`r-${match.index}`}
          type="button"
          className="bestiary-roll-link"
          title="Бросить d20 + модификатор"
          onClick={() => onRoll(expr)}
        >
          {full}
        </button>,
      )
    } else if (diceCount) {
      const expr =
        `${diceCount}d${diceSides}` +
        (modSign && modValue ? ` ${modSign} ${modValue}` : "")
      parts.push(
        <button
          key={`r-${match.index}`}
          type="button"
          className="bestiary-roll-link"
          title="Бросить урон"
          onClick={() => onRoll(expr)}
        >
          {full}
        </button>,
      )
    }
    last = match.index + full.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <>{parts}</>
}

function ActionList({
  title,
  items,
  onRoll,
}: {
  title: string
  items: MonsterAction[]
  onRoll: (expr: string) => void
}) {
  if (!items.length) return null
  return (
    <section className="bestiary-section">
      <h4>{title}</h4>
      <ul className="bestiary-action-list">
        {items.map((a, i) => {
          const desc = a.descriptionRu || a.description
          return (
            <li key={i}>
              <strong>{a.nameRu || a.name}.</strong>{" "}
              <RollableText text={desc} onRoll={onRoll} />
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function MonsterCard({
  monster,
  onRoll,
  onAdd,
  onCopy,
  canAdd,
}: {
  monster: Monster
  onRoll: (expr: string) => void
  onAdd: () => void
  onCopy: () => void
  canAdd: boolean
}) {
  const r = ru(monster)
  const header = [r.size, r.type, r.alignment].filter(Boolean).join(", ")
  const dexMod = abilityModifier(monster.abilities.dex)
  const saves = monster.saves
    ? (Object.entries(monster.saves) as Array<[keyof AbilityScores, number]>)
        .map(([k, v]) => {
          const label =
            ABILITY_LABELS.find(a => a.key === k)?.label ?? k.toUpperCase()
          return `${label} ${formatModifier(v)}`
        })
        .join(", ")
    : ""

  return (
    <article className="bestiary-card">
      <header className="bestiary-card-head">
        <div>
          <h3>{r.name}</h3>
          {header && <p className="bestiary-sub">{header}</p>}
        </div>
        <div className="bestiary-card-buttons">
          <button type="button" onClick={onCopy}>
            Копировать в свои
          </button>
          <button
            type="button"
            className="primary"
            onClick={onAdd}
            disabled={!canAdd}
            title={
              canAdd
                ? "Добавить в трекер инициативы с автоброском"
                : "Откройте сцену, чтобы добавить"
            }
          >
            Добавить в бой
          </button>
        </div>
      </header>

      <div className="bestiary-core-stats">
        <div>
          <span>КЗ</span>
          <strong>{monster.ac}</strong>
        </div>
        <div>
          <span>ХП</span>
          <strong>
            {monster.hp}
            {monster.hitDice ? <em> ({monster.hitDice})</em> : null}
          </strong>
        </div>
        <div>
          <span>Скорость</span>
          <strong>{r.speed || "—"}</strong>
        </div>
        <div>
          <span>ПО</span>
          <strong>{monster.cr}</strong>
        </div>
        <div>
          <span>Инициатива</span>
          <strong>
            {formatModifier(dexMod)} <em>(ЛОВ)</em>
          </strong>
        </div>
      </div>

      <div className="bestiary-abilities">
        {ABILITY_LABELS.map(a => (
          <div key={a.key} className="bestiary-ability">
            <span>{a.label}</span>
            <strong>{monster.abilities[a.key]}</strong>
            <em>({abilityMod(monster.abilities[a.key])})</em>
          </div>
        ))}
      </div>

      <dl className="bestiary-meta">
        {saves && (
          <>
            <dt>Спасброски</dt>
            <dd>{saves}</dd>
          </>
        )}
        {monster.skills && (
          <>
            <dt>Навыки</dt>
            <dd>{monster.skills}</dd>
          </>
        )}
        {monster.damageVulnerabilities && (
          <>
            <dt>Уязвимости</dt>
            <dd>{monster.damageVulnerabilities}</dd>
          </>
        )}
        {monster.damageResistances && (
          <>
            <dt>Сопротивления</dt>
            <dd>{monster.damageResistances}</dd>
          </>
        )}
        {monster.damageImmunities && (
          <>
            <dt>Иммунитеты к урону</dt>
            <dd>{monster.damageImmunities}</dd>
          </>
        )}
        {monster.conditionImmunities && (
          <>
            <dt>Иммунитеты к состояниям</dt>
            <dd>{monster.conditionImmunities}</dd>
          </>
        )}
        {r.senses && (
          <>
            <dt>Чувства</dt>
            <dd>{r.senses}</dd>
          </>
        )}
        {r.languages && (
          <>
            <dt>Языки</dt>
            <dd>{r.languages}</dd>
          </>
        )}
      </dl>

      <ActionList title="Особенности" items={monster.traits ?? []} onRoll={onRoll} />
      <ActionList title="Действия" items={monster.actions ?? []} onRoll={onRoll} />
      <ActionList title="Реакции" items={monster.reactions ?? []} onRoll={onRoll} />
      <ActionList
        title="Легендарные действия"
        items={monster.legendaryActions ?? []}
        onRoll={onRoll}
      />
    </article>
  )
}