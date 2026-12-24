export interface ParsedDice {
    dice: Array<{ count: number; sides: number }>
    modifier: number
    /** true, если это чистый модификатор вида "+5" — значит бросаем 1d20+5 */
    isAttack: boolean
    original: string
  }
  
  export interface DiceRollResult {
    expression: string
    total: number
    terms: Array<{ count: number; sides: number; rolls: number[] }>
    modifier: number
    isCrit: boolean
    isFail: boolean
  }
  
  const rollDie = (sides: number): number =>
    Math.floor(Math.random() * sides) + 1
  
  /** Парсит "1к8 + 3", "1d8+3", "2к6", "+5" (атака), "1к6 + 1к4 - 1". */
  export function parseDiceExpression(expr: string): ParsedDice | null {
    if (!expr) return null
    const normalized = expr
      .replace(/к/g, "d")
      .replace(/К/g, "d")
      .replace(/−/g, "-")
      .replace(/\s+/g, "")
  
    // Чистый модификатор — атака (1d20 + N)
    const modOnly = normalized.match(/^([+-]\d+)$/)
    if (modOnly) {
      return {
        dice: [],
        modifier: parseInt(modOnly[1], 10),
        isAttack: true,
        original: expr,
      }
    }
  
    const tokens = normalized.match(/[+-]?[^+-]+/g)
    if (!tokens) return null
  
    const dice: Array<{ count: number; sides: number }> = []
    let modifier = 0
    let hasDice = false
  
    for (const token of tokens) {
      const diceMatch = token.match(/^([+-]?)(\d+)d(\d+)$/)
      if (diceMatch) {
        const count = parseInt(diceMatch[2], 10)
        const sides = parseInt(diceMatch[3], 10)
        if (count > 0 && sides > 0 && count <= 100 && sides <= 1000) {
          dice.push({ count, sides })
          hasDice = true
        }
        continue
      }
      const numMatch = token.match(/^([+-]?)(\d+)$/)
      if (numMatch) {
        const sign = numMatch[1] === "-" ? -1 : 1
        modifier += sign * parseInt(numMatch[2], 10)
        continue
      }
      return null
    }
  
    if (!hasDice) return null
    return { dice, modifier, isAttack: false, original: expr }
  }
  
  export function rollParsed(parsed: ParsedDice): DiceRollResult {
    const terms: Array<{ count: number; sides: number; rolls: number[] }> = []
    let total = 0
  
    if (parsed.isAttack) {
      const d20 = rollDie(20)
      terms.push({ count: 1, sides: 20, rolls: [d20] })
      total = d20 + parsed.modifier
      return {
        expression: parsed.original,
        total,
        terms,
        modifier: parsed.modifier,
        isCrit: d20 === 20,
        isFail: d20 === 1,
      }
    }
  
    for (const die of parsed.dice) {
      const rolls: number[] = []
      for (let i = 0; i < die.count; i++) rolls.push(rollDie(die.sides))
      terms.push({ count: die.count, sides: die.sides, rolls })
      total += rolls.reduce((a, b) => a + b, 0)
    }
    total += parsed.modifier
  
    // Крит/провал — только если это одиночный d20 (например "1к20 + 3")
    let isCrit = false
    let isFail = false
    if (terms.length === 1 && terms[0].sides === 20 && terms[0].count === 1) {
      isCrit = terms[0].rolls[0] === 20
      isFail = terms[0].rolls[0] === 1
    }
  
    return {
      expression: parsed.original,
      total,
      terms,
      modifier: parsed.modifier,
      isCrit,
      isFail,
    }
  }
  
  export function rollDiceExpression(expr: string): DiceRollResult | null {
    const parsed = parseDiceExpression(expr)
    if (!parsed) return null
    return rollParsed(parsed)
  }
  
  export function abilityModifier(score: number): number {
    return Math.floor((score - 10) / 2)
  }
  
  export function formatModifier(mod: number): string {
    return mod >= 0 ? `+${mod}` : `${mod}`
  }
  
  export function parseCRToNumeric(cr: string): number {
    const trimmed = cr.trim()
    if (trimmed.includes("/")) {
      const [num, den] = trimmed.split("/").map(Number)
      if (!isNaN(num) && !isNaN(den) && den !== 0) return num / den
    }
    const n = parseFloat(trimmed)
    return isNaN(n) ? 0 : n
  }