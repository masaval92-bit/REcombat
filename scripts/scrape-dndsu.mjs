#!/usr/bin/env node
/**
 * Скрапер бестиария dnd.su для REcombat (v4, мультисайт).
 *
 * Сайты:
 *   2014 → https://5e14.dnd.su/bestiary/
 *   2024 → https://next.dnd.su/bestiary/
 *
 * Запуск:
 *   node scripts/scrape-dndsu.mjs                         — обе редакции
 *   node scripts/scrape-dndsu.mjs --site=2014             — только 2014
 *   node scripts/scrape-dndsu.mjs --site=2024             — только 2024
 *   node scripts/scrape-dndsu.mjs --site=2014 --limit=20  — тест 2014 на 20 монстрах
 *   node scripts/scrape-dndsu.mjs --dump-html=https://... — сохранить сырой HTML страницы
 */

import { writeFile, mkdir } from "node:fs/promises"
import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import puppeteer from "puppeteer"
import * as cheerio from "cheerio"

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, "..")
const OUT_DIR = resolve(ROOT, "public", "data")

const DELAY_MS = 600
const SAVE_EVERY = 50

// ---------------------------------------------------------------------------
// Конфигурация сайтов
// ---------------------------------------------------------------------------
const SITES = {
  "2014": {
    version: "5e-2014",
    baseUrl: "https://5e14.dnd.su",
    listUrl: "https://5e14.dnd.su/bestiary/",
    outFile: "bestiary-2014.json",
    /** Пагинация: ?page=N (проверяется автоматически) */
    pagination: "page",
    /** Селектор списка карточек (если известен; иначе ищем по ссылкам) */
    cardLinkSelector: 'a[href*="/bestiary/"]',
  },
  "2024": {
    version: "5e-2024",
    baseUrl: "https://next.dnd.su",
    listUrl: "https://next.dnd.su/bestiary/",
    outFile: "bestiary-2024.json",
    /** У next.dnd.su может быть бесконечная прокрутка или пагинация */
    pagination: "scroll", // пробуем прокрутку; если есть пагинация — можно сменить на "page"
    cardLinkSelector: 'a[href*="/bestiary/"]',
  },
}

// ---------------------------------------------------------------------------
// Аргументы CLI
// ---------------------------------------------------------------------------
const args = {
  site: "both",
  limit: Infinity,
  dumpHtml: null,
}

for (const arg of process.argv.slice(2)) {
  if (arg.startsWith("--site=")) {
    const v = arg.split("=")[1]
    if (["2014", "2024", "both"].includes(v)) args.site = v
  } else if (arg.startsWith("--limit=")) {
    const n = Number(arg.split("=")[1])
    if (Number.isFinite(n) && n > 0) args.limit = n
  } else if (arg.startsWith("--dump-html=")) {
    args.dumpHtml = arg.slice("--dump-html=".length)
  }
}

// ---------------------------------------------------------------------------
// Утилиты
// ---------------------------------------------------------------------------
const sleep = ms => new Promise(r => setTimeout(r, ms))

function clean(s) {
  return String(s ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function cleanStat(s) {
  return clean(s).replace(/([а-яёa-z])\?/gi, "$1")
}

function cleanName(raw) {
  return cleanStat(raw)
    .replace(/\s*[-—–]\s*Бестиарий.*$/i, "")
    .replace(/\s*\(Бестиарий\)\s*$/i, "")
    .trim()
}

function parseCR(cr) {
  const s = cleanStat(cr).replace(",", ".")
  if (s.includes("/")) {
    const [a, b] = s.split("/").map(Number)
    if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) return a / b
  }
  const n = parseFloat(s)
  return Number.isFinite(n) ? n : 0
}

function cleanSlug(url, fallback) {
  try {
    const path = new URL(url).pathname
    return path.split("/").filter(Boolean).pop() || fallback
  } catch {
    return fallback
  }
}

function findLine($, $root, regex) {
  let found = ""
  $root.find("p, li, div, span, tr, td, th").each((_, el) => {
    const t = cleanStat($(el).text())
    if (!t || t.length > 600) return
    if (regex.test(t)) {
      found = t
      return false
    }
  })
  return found
}

// ---------------------------------------------------------------------------
// Сбор ссылок: пагинация или прокрутка
// ---------------------------------------------------------------------------
async function collectMonsterLinks(browser, site, tab) {
  const page = await browser.newPage()
  await page.setUserAgent(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
      "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  )

  const allLinks = new Set()

  const extractLinks = async () => {
    const links = await page.evaluate(selector => {
      const result = new Set()
      document.querySelectorAll(selector).forEach(a => {
        const href = a.getAttribute("href")
        if (!href) return
        if (/\/bestiary\/?$/.test(href)) return
        if (href.includes("?")) return
        try {
          result.add(new URL(href, location.origin).href)
        } catch {}
      })
      return [...result]
    }, site.cardLinkSelector)
    links.forEach(l => allLinks.add(l))
  }

  console.log(`[${tab}] Открываем ${site.listUrl}`)
  await page.goto(site.listUrl, { waitUntil: "networkidle2", timeout: 60000 })

  if (site.pagination === "page") {
    // Пробуем перебирать страницы ?page=N
    let pageNum = 1
    while (true) {
      await page.goto(
        `${site.listUrl}?page=${pageNum}`,
        { waitUntil: "networkidle2", timeout: 60000 },
      ).catch(() => {})
      await page
        .waitForSelector(site.cardLinkSelector, { timeout: 10000 })
        .catch(() => {})
      await extractLinks()
      const count = await page.evaluate(
        selector => document.querySelectorAll(selector).length,
        site.cardLinkSelector,
      )
      if (count === 0) break
      // Проверяем, есть ли ссылка на следующую страницу
      const hasNext = await page.evaluate(p => {
        const nums = [...document.querySelectorAll("a[href*='page=']")]
          .map(a => Number(a.textContent.replace(/\D/g, "")))
          .filter(Boolean)
        const max = Math.max(0, ...nums)
        return max >= p
      }, pageNum + 1)
      if (!hasNext && pageNum > 1) break
      pageNum++
      await sleep(300)
    }
  } else {
    // Бесконечная прокрутка
    for (let i = 0; i < 40; i++) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await sleep(500)
      const h1 = await page.evaluate(() => document.body.scrollHeight)
      if (i > 2) {
        const h2 = await page.evaluate(() => document.body.scrollHeight)
        await sleep(400)
        if (h2 === h1) break
      }
    }
    await extractLinks()
  }

  await page.close()
  return [...allLinks]
}

// ---------------------------------------------------------------------------
// Загрузка карточки
// ---------------------------------------------------------------------------
async function fetchHtml(url) {
  await sleep(DELAY_MS)
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
    },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} для ${url}`)
  return res.text()
}

// ---------------------------------------------------------------------------
// Парсинг (универсальный, по тексту)
// ---------------------------------------------------------------------------
function findRoot($) {
  const $h1 = $("h1").first()
  if ($h1.length) {
    const $ancestor = $h1.closest(
      "article, main, .card, .monster-card, .container, .content",
    )
    if ($ancestor.length) return $ancestor
  }
  return $("body")
}

function parseSubtitle($, $root) {
  let subtitle = ""
  $root
    .find(
      ".size, .type, .monster-size, .monster-type, .subtitle, .card-subtitle, p, div, span, li, h2, h3, small, td",
    )
    .each((_, el) => {
      const t = cleanStat($(el).text())
      if (!t || t.length > 180) return
      if (
        /^(Класс\s*Доспеха|Хиты|Скорость|Опасность|Спасброски|Навыки|Уязвимость|Сопротивление|Иммунитет|Чувства|Языки)/i.test(
          t,
        )
      )
        return
      if (
        /^(Крошечн|Маленьк|Средн|Больш|Огромн|Громадн|Колоссальн)[а-яё]*(\s|$|,)/i.test(
          t,
        )
      ) {
        subtitle = t
        return false
      }
    })

  if (!subtitle) return { size: "", type: "", alignment: "" }

  let rest = subtitle
  let size = ""
  const mSize = rest.match(
    /^(Крошечн[а-яё]*|Маленьк[а-яё]*|Средн[а-яё]*|Больш[а-яё]*|Огромн[а-яё]*|Громадн[а-яё]*|Колоссальн[а-яё]*)/i,
  )
  if (mSize) {
    size = mSize[1]
    rest = rest.slice(mSize[0].length).trim()
    const mAlt = rest.match(
      /^или\s+(Крошечн[а-яё]*|Маленьк[а-яё]*|Средн[а-яё]*|Больш[а-яё]*|Огромн[а-яё]*|Громадн[а-яё]*|Колоссальн[а-яё]*)/i,
    )
    if (mAlt) {
      size += " или " + mAlt[1]
      rest = rest.slice(mAlt[0].length).trim()
    }
  }
  rest = rest.replace(/^[-—–.,?\s]+/, "")

  let type = rest
  let alignment = ""
  let depth = 0
  let splitIdx = -1
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i]
    if (ch === "(") depth++
    else if (ch === ")") depth = Math.max(0, depth - 1)
    else if (ch === "," && depth === 0) {
      splitIdx = i
      break
    }
  }
  if (splitIdx >= 0) {
    type = rest.slice(0, splitIdx).trim()
    alignment = rest.slice(splitIdx + 1).trim()
  }
  return { size, type, alignment }
}

function parseAbilities($, $root) {
  const abilities = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }
  const mapKey = raw => {
    const s = clean(raw).replace(/[.:]+$/, "").toUpperCase()
    if (s.startsWith("СИЛ") || s === "STR" || s === "STRENGTH") return "str"
    if (s.startsWith("ЛОВ") || s === "DEX" || s === "DEXTERITY") return "dex"
    if (s.startsWith("ТЕЛ") || s === "CON" || s === "CONSTITUTION") return "con"
    if (s.startsWith("ИНТ") || s === "INT" || s === "INTELLIGENCE") return "int"
    if (s.startsWith("МДР") || s.startsWith("МУДР") || s === "WIS" || s === "WISDOM")
      return "wis"
    if (s.startsWith("ХАР") || s === "CHA" || s === "CHARISMA") return "cha"
    return null
  }

  $root.find("table").each((_, table) => {
    const $t = $(table)
    const rows = $t.find("tr").toArray()
    if (!rows.length) return
    for (let r = 0; r < rows.length - 1; r++) {
      const headerCells = $(rows[r]).find("td, th").toArray()
      const keys = headerCells.map(c => mapKey($(c).text()))
      if (keys.filter(Boolean).length >= 3) {
        const nextCells = $(rows[r + 1]).find("td, th").toArray()
        nextCells.forEach((cell, idx) => {
          const key = keys[idx]
          if (!key) return
          const m = cleanStat($(cell).text()).match(/-?\d+/)
          if (m) abilities[key] = Number(m[0])
        })
        return false
      }
    }
    rows.forEach(tr => {
      const cells = $(tr).find("td, th").toArray()
      if (cells.length < 2) return
      const key = mapKey($(cells[0]).text())
      if (!key) return
      const m = cleanStat($(cells[1]).text()).match(/-?\d+/)
      if (m) abilities[key] = Number(m[0])
    })
  })

  let blockText = ""
  let bestLen = Infinity
  $root.find("div, ul, ol, p, li, section, tbody, tr").each((_, el) => {
    const t = cleanStat($(el).text())
    if (!t || t.length > 400) return
    const hits = [/СИЛ/i, /ЛОВ/i, /ТЕЛ/i, /ИНТ/i, /МДР|МУДР/i, /ХАР/i].filter(re =>
      re.test(t),
    ).length
    if (hits >= 3 && t.length < bestLen) {
      bestLen = t.length
      blockText = t
    }
  })

  if (blockText) {
    const re =
      /(СИЛ[А-ЯЁ]*|ЛОВ[А-ЯЁ]*|ТЕЛ[А-ЯЁ]*|ИНТ[А-ЯЁ]*|МДР|МУДР[А-ЯЁ]*|ХАР[А-ЯЁ]*|STR|DEX|CON|INT|WIS|CHA)\s*[:.\-—]?\s*(-?\d+)/gi
    let m
    while ((m = re.exec(blockText)) !== null) {
      const key = mapKey(m[1])
      if (key && Number.isFinite(Number(m[2]))) abilities[key] = Number(m[2])
    }
  }

  return abilities
}

function parseSections($, $root) {
  const out = {
    traits: [],
    actions: [],
    bonusActions: [],
    reactions: [],
    legendaryActions: [],
  }

  const sectionMap = [
    [/^(Особенности|Свойства|Traits?)$/i, "traits"],
    [/^(Действия|Actions?)$/i, "actions"],
    [/^(Бонусные\s+действия|Bonus\s+Actions?)$/i, "bonusActions"],
    [/^(Реакции|Reactions?)$/i, "reactions"],
    [/^(Легендарные\s+действия|Legendary\s+Actions?)$/i, "legendaryActions"],
  ]

  const stopRe =
    /^(Описание|Описания|Игровой персонаж|Враги Стихийного|Поиск семи|История|Сюжет|Lore|Description)/i

  const detectSection = text => {
    const t = cleanStat(text).replace(/[:：]+$/, "").trim()
    for (const [re, key] of sectionMap) if (re.test(t)) return key
    return null
  }

  let current = null
  let seenStats = false
  let hadSection = false
  const seen = new Set()

  const pushEntry = (section, name, desc) => {
    const n = cleanStat(name).replace(/[.:]+$/, "").trim()
    const d = cleanStat(desc).replace(/^[.:\-—\s]+/, "").trim()
    if (!n && !d) return
    const key = `${section}|${n}|${d.slice(0, 80)}`
    if (seen.has(key)) return
    seen.add(key)
    out[section].push({
      name: n,
      nameRu: n,
      description: d,
      descriptionRu: d,
    })
  }

  $root.find("h1, h2, h3, h4, h5, h6, p, li").each((_, el) => {
    const $el = $(el)
    if (
      $el.parents(
        ".comments, .comment, nav, footer, aside, .sidebar, .description, .lore, .monster-description",
      ).length
    )
      return
    if ($el.parents("p, li").length) return

    const tag = (el.tagName || "").toLowerCase()
    const fullRaw = cleanStat($el.text())
    if (!fullRaw) return
    if (/Хиты|Скорость|Опасность|Класс\s*Доспеха/i.test(fullRaw)) seenStats = true

    const $clone = $el.clone()
    $clone.find("br").replaceWith("\n[[BR]]\n")
    const rawSegments = $clone.text().split("[[BR]]").map(cleanStat).filter(Boolean)

    const segs = []
    if (rawSegments.length <= 1) {
      segs.push(extractSegmentInfo($, $el))
    } else {
      let buf = { name: "", text: "" }
      const flush = () => {
        if (buf.name || cleanStat(buf.text)) segs.push({ ...buf })
        buf = { name: "", text: "" }
      }
      const walk = nodes => {
        nodes.forEach(node => {
          if (node.type === "text") buf.text += node.data
          else if (node.name === "br") flush()
          else if (["strong", "b", "em", "i"].includes(node.name)) {
            const t = cleanStat($(node).text())
            if (!buf.name && !cleanStat(buf.text)) buf.name = t
            else buf.text += " " + t
          } else if (node.children) walk(node.children)
          else if (node.data) buf.text += node.data
        })
      }
      walk($el.get(0).children || [])
      flush()
    }

    for (const seg of segs) {
      let text = cleanStat(seg.text)
      let lead = cleanStat(seg.name)
      let raw = text ? (lead ? `${lead} ${text}` : text) : lead
      if (!raw) continue

      if (
        /^(Класс\s*Доспеха|Хиты|Скорость|Опасность|Спасброски|Навыки|Уязвимость|Сопротивление|Иммунитет|Чувства|Языки|СИЛ|ЛОВ|ТЕЛ|ИНТ|МДР|МУДР|ХАР)/i.test(
          raw,
        )
      )
        continue

      const checkHead = cand => {
        const t = cleanStat(cand).replace(/[:：]+$/, "").trim()
        if (!t) return null
        if (stopRe.test(t)) return { stop: true }
        const key = detectSection(t)
        if (key) return { section: key }
        return null
      }

      let head = checkHead(lead) || checkHead(raw)
      if (head) {
        if (head.stop) {
          current = null
          continue
        }
        if (head.section) {
          current = head.section
          hadSection = true
          if (lead) lead = ""
          raw = raw
            .replace(
              /^(Особенности|Свойства|Действия|Бонусные\s+действия|Реакции|Легендарные\s+действия|Traits?|Actions?|Bonus\s+Actions?|Reactions?|Legendary\s+Actions?)\s*[:.\-—]?\s*/i,
              "",
            )
            .trim()
          text = raw
          if (!raw) continue
        }
      } else if (stopRe.test(raw)) {
        current = null
        continue
      }

      if (/^h[2-6]$/.test(tag) && !current) continue
      if (/^h[2-6]$/.test(tag)) {
        if (!detectSection(raw)) {
          current = null
          continue
        }
      }

      if (!current) {
        if (seenStats && !hadSection && lead && !stopRe.test(lead)) {
          current = "traits"
          hadSection = true
        } else {
          continue
        }
      }

      let name = lead
      let desc = text
      if (!name) {
        const m = raw.match(/^(.{1,100}?)[.:]\s*(.+)$/)
        if (m) {
          name = cleanStat(m[1])
          desc = cleanStat(m[2])
        } else {
          name = raw
          desc = ""
        }
      } else {
        name = cleanStat(name).replace(/[.:]+$/, "").trim()
        desc = cleanStat(desc).replace(/^[.:\-—\s]+/, "").trim()
      }

      if (!name && !desc) continue
      if (stopRe.test(name)) {
        current = null
        continue
      }

      if (
        desc.length > 600 &&
        !/(атака|попадани|урон|спасброс|досягаем|дистанц|действи|эффект|перезарядк|бросок|проверк|состояни|скорост|хит)/i.test(
          desc,
        )
      ) {
        current = null
        continue
      }

      pushEntry(current, name, desc)
    }
  })

  return out
}

function extractSegmentInfo($, $el) {
  let name = ""
  let text = ""
  const walk = nodes => {
    for (const node of nodes) {
      if (node.type === "text") text += node.data
      else if (["strong", "b", "em", "i"].includes(node.name)) {
        const t = cleanStat($(node).text())
        if (!name && !cleanStat(text)) name = t
        else text += " " + t
      } else if (node.children) walk(node.children)
      else if (node.data) text += node.data
    }
  }
  walk($el.get(0).children || [])
  return { name, text }
}

function parseOptionalLines($, $root) {
  const result = {}
  const getLine = regex => {
    let found = ""
    $root.find("p, li, tr, td, th").each((_, el) => {
      const t = cleanStat($(el).text())
      if (t.length <= 500 && regex.test(t)) {
        found = t
        return false
      }
    })
    return found
  }
  const stripLabel = (text, labelRe) =>
    cleanStat(text.replace(labelRe, "").replace(/^[:\-—\s]+/, ""))

  const savesLine = getLine(/^(Спасброски|Saving Throws)/i)
  if (savesLine) {
    const ruKeyMap = {
      сил: "str",
      лов: "dex",
      тел: "con",
      инт: "int",
      мдр: "wis",
      хар: "cha",
    }
    const saves = {}
    for (const m of savesLine.matchAll(
      /(Сил|Лов|Тел|Инт|Мдр|Хар)[а-яё]*\s*([+-]?\d+)/gi,
    )) {
      const key = ruKeyMap[m[1].toLowerCase()]
      if (key) saves[key] = Number(m[2])
    }
    if (Object.keys(saves).length) result.saves = saves
  }
  const skillsLine = getLine(/^(Навыки|Skills)/i)
  if (skillsLine)
    result.skills = stripLabel(skillsLine, /^(Навыки|Skills)[:\s]*/i)

  const vulnLine = getLine(/^(Уязвимость|Уязвимости|Damage Vulnerabilities)/i)
  if (vulnLine)
    result.damageVulnerabilities = stripLabel(
      vulnLine,
      /^(Уязвимость[а-яё]*|Damage Vulnerabilities)[:\s]*/i,
    )

  const resistLine = getLine(
    /^(Сопротивление|Сопротивления|Damage Resistances)/i,
  )
  if (resistLine)
    result.damageResistances = stripLabel(
      resistLine,
      /^(Сопротивлени[ея]|Damage Resistances)[:\s]*/i,
    )

  const dmgImmLine = getLine(
    /^(Иммунитет к урону|Иммунитеты к урону|Damage Immunities)/i,
  )
  if (dmgImmLine)
    result.damageImmunities = stripLabel(
      dmgImmLine,
      /^(Иммунитеты? к урону|Damage Immunities)[:\s]*/i,
    )

  const condImmLine = getLine(
    /^(Иммунитет к состояниям|Иммунитеты к состояниям|Condition Immunities)/i,
  )
  if (condImmLine)
    result.conditionImmunities = stripLabel(
      condImmLine,
      /^(Иммунитеты? к состояниям|Condition Immunities)[:\s]*/i,
    )

  const sensesLine = getLine(/^(Чувства|Senses)/i)
  if (sensesLine) {
    const val = stripLabel(sensesLine, /^(Чувства|Senses)[:\s]*/i)
    result.senses = val
    result.sensesRu = val
  }
  const langLine = getLine(/^(Языки|Languages)/i)
  if (langLine) {
    const val = stripLabel(langLine, /^(Языки|Languages)[:\s]*/i)
    result.languages = val
    result.languagesRu = val
  }

  return result
}

function parseMonsterCard(html, url) {
  const $ = cheerio.load(html)
  const $root = findRoot($)

  const rawName =
    cleanStat($root.find("h1").first().text()) ||
    cleanStat($("h1").first().text()) ||
    cleanStat($('meta[property="og:title"]').attr("content")) ||
    cleanStat($("title").text()) ||
    "Unknown"
  const name = cleanName(rawName) || "Unknown"

  const subtitle = parseSubtitle($, $root)

  const acLine = findLine($, $root, /(Класс\s*Доспеха|КД|КЗ|AC)/i)
  let ac = 10
  const acMatch =
    (acLine && acLine.match(/(?:Класс\s*Доспеха|КД|КЗ|AC)\s*[:\-—]?\s*(\d+)/i)) ||
    cleanStat($root.text()).match(/(?:Класс\s*Доспеха|КД|КЗ)\s*[:\-—]?\s*(\d+)/i)
  if (acMatch) ac = Number(acMatch[1])

  const hpLine = findLine($, $root, /(Хиты|ХП|HP)/i)
  let hp = 10
  let hpFormula = ""
  const hpMatch =
    (hpLine &&
      hpLine.match(/(?:Хиты|ХП|HP)\s*[:\-—]?\s*(\d+)(?:\s*\(([^)]+)\))?/i)) ||
    cleanStat($root.text()).match(
      /(?:Хиты|ХП)\s*[:\-—]?\s*(\d+)(?:\s*\(([^)]+)\))?/i,
    )
  if (hpMatch) {
    hp = Number(hpMatch[1])
    hpFormula = hpMatch[2]
      ? cleanStat(hpMatch[2]).replace(/к/g, "d").replace(/[–—−]/g, "-")
      : ""
  }

  const speedLine = findLine($, $root, /^Скорость/i)
  const speed = speedLine
    ? cleanStat(speedLine.replace(/^Скорость\s*[:\-—]?\s*/i, ""))
    : ""

  const crLine = findLine($, $root, /(Опасность|ОП|ПО|CR|Challenge)/i)
  let cr = "0"
  const crMatch =
    (crLine &&
      crLine.match(
        /(?:Опасность|ОП|ПО|CR|Challenge)\s*[:\-—]?\s*([0-9]+(?:\s*\/\s*[0-9]+)?(?:[.,][0-9]+)?)/i,
      )) ||
    cleanStat($root.text()).match(
      /(?:Опасность|ОП|ПО)\s*[:\-—]?\s*([0-9]+(?:\s*\/\s*[0-9]+)?(?:[.,][0-9]+)?)/i,
    )
  if (crMatch) cr = cleanStat(crMatch[1]).replace(/\s+/g, "")
  const crNumeric = parseCR(cr)

  const abilities = parseAbilities($, $root)
  const sections = parseSections($, $root)
  const optional = parseOptionalLines($, $root)

  return {
    id: cleanSlug(url, `monster-${Date.now()}`),
    name,
    nameRu: name,
    size: subtitle.size,
    sizeRu: subtitle.size,
    type: subtitle.type,
    typeRu: subtitle.type,
    alignment: subtitle.alignment,
    alignmentRu: subtitle.alignment,
    ac,
    hp,
    hpFormula,
    speed,
    speedRu: speed,
    abilities,
    ...optional,
    cr,
    crNumeric,
    traits: sections.traits,
    actions: sections.actions,
    bonusActions: sections.bonusActions,
    reactions: sections.reactions,
    legendaryActions: sections.legendaryActions,
    source: url,
  }
}

// ---------------------------------------------------------------------------
// Прогон одной базы
// ---------------------------------------------------------------------------
async function saveBase(site, monsters) {
  if (!existsSync(OUT_DIR)) await mkdir(OUT_DIR, { recursive: true })
  const fileName =
    args.limit < Infinity
      ? site.outFile.replace(/\.json$/, "-test.json")
      : site.outFile
  const outPath = resolve(OUT_DIR, fileName)
  await writeFile(
    outPath,
    JSON.stringify({ version: site.version, monsters }, null, 2),
    "utf8",
  )
  return outPath
}

async function processSite(browser, siteKey) {
  const site = SITES[siteKey]
  console.log(`\n[${siteKey}] Начинаем: ${site.listUrl}`)

  let links
  try {
    links = await collectMonsterLinks(browser, site, siteKey)
  } catch (err) {
    console.error(`[${siteKey}] Не удалось получить список: ${err.message}`)
    return []
  }

  if (!links.length) {
    console.warn(
      `[${siteKey}] Ссылок не найдено. Возможно, сайт изменил разметку или список грузится иначе.`,
    )
    return []
  }

  const total = Math.min(links.length, args.limit)
  if (args.limit < Infinity) links = links.slice(0, args.limit)

  console.log(
    `[${siteKey}] Найдено карточек: ${links.length}` +
      (args.limit < Infinity ? ` (лимит ${args.limit})` : ""),
  )

  const monsters = []
  let processed = 0

  for (const url of links) {
    processed++
    try {
      const html = await fetchHtml(url)
      const monster = parseMonsterCard(html, url)
      monsters.push(monster)
      console.log(
        `[${siteKey}] ${processed}/${total}: ${monster.nameRu} ` +
          `(${monster.size} ${monster.type}, КЗ ${monster.ac}, ХП ${monster.hp}` +
          `${monster.hpFormula ? ` [${monster.hpFormula}]` : ""}, ОП ${monster.cr}, ` +
          `traits:${monster.traits.length}, actions:${monster.actions.length}, ` +
          `bonus:${monster.bonusActions.length})`,
      )
    } catch (err) {
      console.error(`[${siteKey}] Ошибка на ${url}: ${err.message}`)
    }

    if (processed % SAVE_EVERY === 0) {
      const p = await saveBase(site, monsters)
      console.log(`[${siteKey}] Промежуточное сохранение (${monsters.length}) → ${p}`)
    }
  }

  const p = await saveBase(site, monsters)
  console.log(`[${siteKey}] Готово: ${monsters.length} монстров → ${p}`)
  return monsters
}

// ---------------------------------------------------------------------------
// Точка входа
// ---------------------------------------------------------------------------
async function main() {
  if (args.dumpHtml) {
    console.log(`Скачиваем ${args.dumpHtml} ...`)
    const html = await fetchHtml(args.dumpHtml)
    if (!existsSync(OUT_DIR)) await mkdir(OUT_DIR, { recursive: true })
    const out = resolve(OUT_DIR, "dump.html")
    await writeFile(out, html, "utf8")
    console.log(`Сохранено: ${out}`)
    return
  }

  console.log("Скрапер бестиария (v4, мультисайт)")
  console.log("Пауза между запросами:", DELAY_MS, "мс")
  console.log("Сайт:", args.site)
  if (args.limit < Infinity) console.log("Лимит:", args.limit)

  const sitesToProcess = args.site === "both" ? ["2014", "2024"] : [args.site]

  const browser = await puppeteer.launch({
    headless: "new",
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  })

  try {
    for (const siteKey of sitesToProcess) {
      if (!SITES[siteKey]) {
        console.warn(`Неизвестный сайт: ${siteKey}`)
        continue
      }
      await processSite(browser, siteKey)
    }
  } finally {
    await browser.close()
  }

  console.log("\nВсе базы обработаны.")
}

main().catch(err => {
  console.error("Критическая ошибка:", err)
  process.exit(1)
})