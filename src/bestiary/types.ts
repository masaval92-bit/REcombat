export interface AbilityScores {
    str: number
    dex: number
    con: number
    int: number
    wis: number
    cha: number
  }
  
  export interface MonsterAction {
    name: string
    nameRu?: string
    description: string
    descriptionRu?: string
  }
  
  export interface Monster {
    id: string
    name: string
    nameRu?: string
    size?: string
    sizeRu?: string
    type?: string
    typeRu?: string
    alignment?: string
    alignmentRu?: string
    ac: number
    hp: number
    hitDice?: string
    speed?: string
    speedRu?: string
    abilities: AbilityScores
    saves?: Partial<Record<keyof AbilityScores, number>>
    skills?: string
    damageVulnerabilities?: string
    damageResistances?: string
    damageImmunities?: string
    conditionImmunities?: string
    senses?: string
    sensesRu?: string
    languages?: string
    languagesRu?: string
    cr: string
    crNumeric: number
    traits?: MonsterAction[]
    actions?: MonsterAction[]
    reactions?: MonsterAction[]
    legendaryActions?: MonsterAction[]
    source?: string
  }
  
  export interface BestiaryFile {
    version?: string
    monsters: Monster[]
  }
  
  export type BestiaryTab = "2024" | "2014" | "custom"