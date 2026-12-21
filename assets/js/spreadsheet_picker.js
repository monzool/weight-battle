import {createWeighInPanel} from "./weigh_in_panel"
import {createWeighInChart} from "./weigh_in_chart"

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = src
    script.async = true
    script.referrerPolicy = "no-referrer-when-downgrade"
    script.addEventListener("load", resolve, {once: true})
    script.addEventListener("error", reject, {once: true})
    document.head.append(script)
  })
}

async function loadPicker() {
  await loadScript("https://apis.google.com/js/api.js")
  await new Promise((resolve, reject) => {
    window.gapi.load("picker", {
      callback: resolve,
      onerror: reject,
      timeout: 10000,
      ontimeout: reject,
    })
  })
}

function spreadsheetUrl(id) {
  return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`
}

const weighInsTitle = "Weigh-ins"
const weighInsHeaders = ["Date", "Weight (kg)"]
const membersTitle = "Members"
const membersHeaders = ["Tournament ID", "Participant name", "Spreadsheet URL"]
const memberColors = ["#2563eb", "#db2777", "#b45309", "#7c3aed", "#be123c", "#4d7c0f"]
const recentLimit = 5

function readRecentSpreadsheets(key) {
  try {
    const stored = JSON.parse(window.localStorage.getItem(key))
    if (!Array.isArray(stored)) return []

    return stored.filter(entry =>
      typeof entry?.id === "string" && /^[\w-]+$/.test(entry.id) && typeof entry.title === "string"
    ).slice(0, recentLimit)
  } catch {
    return []
  }
}

async function readSpreadsheet(id, token, {signal, apiKey, range} = {}) {
  const url = new URL(spreadsheetUrl(id))
  url.searchParams.set(
    "fields",
    "properties(title),sheets(properties(sheetId,title,sheetType),data(rowData(values(userEnteredValue,effectiveValue,effectiveFormat(numberFormat(type))))))"
  )
  if (range) url.searchParams.set("ranges", range)

  const response = await fetch(url, {
    headers: apiKey ? {"X-Goog-Api-Key": apiKey} : {Authorization: `Bearer ${token}`},
    signal,
  })
  if (!response.ok) {
    const error = new Error("Sheets request failed")
    error.status = response.status
    throw error
  }
  return response.json()
}

function needsSpreadsheetAccess(error) {
  return [401, 403, 404].includes(error.status)
}

async function readMemberSpreadsheet(id, token, {apiKey, signal, range = `'${weighInsTitle}'!A:B`}) {
  if (apiKey) {
    try {
      return await readSpreadsheet(id, null, {apiKey, signal, range})
    } catch (error) {
      if (!needsSpreadsheetAccess(error)) throw error
    }
  }

  return readSpreadsheet(id, token, {signal, range})
}

function emptyTab(spreadsheet) {
  if (spreadsheet.sheets?.length !== 1) return

  const [tab] = spreadsheet.sheets
  if (tab.properties.sheetType !== "GRID") return

  const hasContent = tab.data?.some(grid =>
    grid.rowData?.some(row =>
      row.values?.some(cell => cell.userEnteredValue || cell.effectiveValue)
    )
  )
  if (!hasContent) return tab.properties
}

function findTab(spreadsheet, title) {
  return spreadsheet.sheets?.find(({properties}) => properties.title === title)
}

function headerIssue(tab, title, headers) {
  if (tab.properties.sheetType !== "GRID") {
    return `The ${title} tab must be a regular sheet. Choose another spreadsheet.`
  }

  const cells = tab.data?.[0]?.rowData?.[0]?.values ?? []
  const headersMatch = headers.every((header, index) =>
    cells[index]?.effectiveValue?.stringValue === header
  )

  if (!headersMatch) {
    const headerList = headers.map(header => `“${header}”`).join(", ")
    return `The ${title} tab needs these headers in order: ${headerList}. Update the headers or choose another spreadsheet.`
  }
}

function weighInsIssue(spreadsheet) {
  const tab = findTab(spreadsheet, weighInsTitle)
  if (!tab) {
    return emptyTab(spreadsheet)
      ? "No Weigh-ins tab found. Set up this empty spreadsheet or choose another."
      : "No Weigh-ins tab found. Add a tab named Weigh-ins or choose another spreadsheet."
  }
  return headerIssue(tab, weighInsTitle, weighInsHeaders)
}

function spreadsheetStatus(spreadsheet) {
  const issue = weighInsIssue(spreadsheet)
  if (issue) return issue

  const members = findTab(spreadsheet, membersTitle)
  if (!members) return "Weigh-ins layout is valid. The Members tab is missing."

  return headerIssue(members, membersTitle, membersHeaders) ??
    "Weigh-ins and Members layouts are valid."
}

function weighInDate(cell) {
  const value = cell?.effectiveValue
  const format = cell?.effectiveFormat?.numberFormat?.type
  if (Number.isFinite(value?.numberValue) && ["DATE", "DATE_TIME"].includes(format)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value.numberValue) * 86_400_000)
    if (Number.isFinite(date.getTime())) return date.toISOString().split("T")[0]
  }

  return isoDate(value?.stringValue?.trim())
}

function isoDate(text) {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return

  const date = new Date(text)
  if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(`${text}T`)) return text
}

function decimalWeight(text) {
  const trimmed = text?.trim() ?? ""
  if (!/^\d+(?:[.,]\d+)?$/.test(trimmed)) return

  const weight = Number(trimmed.replace(",", "."))
  if (Number.isFinite(weight) && weight > 0) return weight
}

function readWeighIns(tab) {
  const entries = []
  let invalidCount = 0
  const rows = tab.data?.[0]?.rowData ?? []

  for (const {values = []} of rows.slice(1)) {
    const [dateCell, weightCell] = values
    if (![dateCell, weightCell].some(cell => cell?.userEnteredValue || cell?.effectiveValue)) continue

    const date = weighInDate(dateCell)
    const value = weightCell?.effectiveValue
    const weight = value?.numberValue ?? decimalWeight(value?.stringValue)

    if (date && Number.isFinite(weight) && weight > 0) {
      entries.push({date, weight})
    } else {
      invalidCount += 1
    }
  }

  entries.sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
  return {entries, invalidCount}
}

function writeHeaders(sheetId, headers) {
  const values = headers.map(stringValue => ({userEnteredValue: {stringValue}}))
  return {
    updateCells: {
      start: {sheetId, rowIndex: 0, columnIndex: 0},
      rows: [{values}],
      fields: "userEnteredValue",
    },
  }
}

function updateSpreadsheet(id, token, requests) {
  return fetch(`${spreadsheetUrl(id)}:batchUpdate`, {
    method: "POST",
    headers: {Authorization: `Bearer ${token}`, "Content-Type": "application/json"},
    body: JSON.stringify({requests}),
  })
}

function appendRow(id, token, sheetId, values) {
  return appendRows(id, token, sheetId, [values])
}

function appendRows(id, token, sheetId, rows) {
  return updateSpreadsheet(id, token, [{
    appendCells: {
      sheetId,
      rows: rows.map(values => ({values: values.map(userEnteredValue => ({userEnteredValue}))})),
      fields: "userEnteredValue",
    },
  }])
}

function linkedSpreadsheetId(link) {
  try {
    const url = new URL(link)
    if (url.origin !== "https://docs.google.com" || url.username || url.password) return

    return url.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/(?!e\/)([\w-]+)(?:\/|$)/)?.[1]
  } catch {
    return
  }
}

function memberRows(tab, ownId) {
  const members = new Map()
  for (const {values} of tab.data?.[0]?.rowData?.slice(1) ?? []) {
    const name = values?.[1]?.effectiveValue?.stringValue?.trim()
    const link = values?.[2]?.effectiveValue?.stringValue?.trim()
    const id = linkedSpreadsheetId(link)
    if (name && id && id !== ownId && !members.has(id)) members.set(id, {name, link})
  }
  return members
}

function memberLinkIds(tab) {
  const rows = tab.data?.[0]?.rowData ?? []
  return new Set(rows.slice(1).map(({values}) =>
    linkedSpreadsheetId(values?.[2]?.effectiveValue?.stringValue)
  ))
}

async function discoverMembers(ownId, roster, readMembers, signal) {
  const visited = new Set([ownId, ...roster.keys()])
  const queue = [...roster.keys()]
  const found = new Map()
  let unreadable = 0

  for (const id of queue) {
    if (signal.aborted) break

    try {
      const sheet = await readMembers(id)
      const tab = findTab(sheet, membersTitle)
      if (!tab || headerIssue(tab, membersTitle, membersHeaders)) {
        unreadable += 1
        continue
      }

      for (const [memberId, member] of memberRows(tab, ownId)) {
        if (visited.has(memberId)) continue
        visited.add(memberId)
        queue.push(memberId)
        found.set(memberId, member)
      }
    } catch {
      if (!signal.aborted) unreadable += 1
    }
  }

  return {found, unreadable}
}

function showValidation(check, valid) {
  check.textContent = valid ? "✅" : "❌"
  check.setAttribute("aria-label", valid ? "Valid" : "Invalid")
}

async function initialize(container) {
  const button = document.getElementById("choose-spreadsheet")
  const status = document.getElementById("spreadsheet-picker-status")
  const selection = document.getElementById("spreadsheet-selection")
  const recentSection = document.getElementById("recent-spreadsheets")
  const recentList = document.getElementById("recent-spreadsheet-list")
  const title = document.getElementById("spreadsheet-title")
  const weighInsCheck = document.getElementById("weigh-ins-valid")
  const membersCheck = document.getElementById("members-valid")
  const setup = document.getElementById("setup-spreadsheet")
  const weighIns = document.getElementById("weigh-ins")
  const ownPanel = createWeighInPanel(weighIns)
  const ownPane = document.getElementById("own-weigh-ins")
  const groupChartSection = document.getElementById("group-weigh-in-chart")
  const groupChart = createWeighInChart(
    document.getElementById("group-weigh-in-canvas"),
    document.getElementById("group-weigh-in-empty"),
    document.getElementById("group-weigh-in-legend")
  )
  const participantSwitcher = document.getElementById("participant-switcher")
  const ownParticipant = document.getElementById("show-own-weigh-ins")
  const participantButtons = document.getElementById("member-switcher-buttons")
  const memberPanes = document.getElementById("member-weigh-ins")
  const memberTemplate = document.getElementById("member-weigh-in-template")
  const form = document.getElementById("weigh-in-form")
  const save = document.getElementById("save-weigh-in")
  const saveMessage = document.getElementById("weigh-in-save-message")
  const addMember = document.getElementById("add-member")
  const memberDialog = document.getElementById("add-member-dialog")
  const memberForm = document.getElementById("add-member-form")
  const memberSave = document.getElementById("save-member")
  const memberCancel = document.getElementById("cancel-add-member")
  const memberMessage = document.getElementById("member-save-message")
  const discovery = document.getElementById("member-discovery")
  const discoveryList = document.getElementById("discovered-members")
  const discoveryStatus = document.getElementById("member-discovery-status")
  const discoveryResult = document.getElementById("member-discovery-result")
  const addDiscovered = document.getElementById("add-discovered-members")
  const {clientId, apiKey, projectNumber, googleSubject} = container.dataset
  const scope = "https://www.googleapis.com/auth/drive.file"
  const recentKey = `weight-battle:recent-spreadsheets:${clientId}:${googleSubject}`
  let recent = readRecentSpreadsheets(recentKey)
  let selected
  let activeParticipant
  let ownEntries = []
  let members = new Map()
  let memberLoad = new AbortController()
  let requestPicker
  let discovered = new Map()

  function showRecent() {
    const items = recent.map(entry => {
      const item = document.createElement("li")
      const open = document.createElement("button")
      open.type = "button"
      open.className = "max-w-full break-words rounded-lg border border-zinc-300 px-3 py-1.5 text-left text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      open.textContent = entry.title
      open.addEventListener("click", () => requestPicker(undefined, entry))
      item.className = "min-w-0 max-w-full"
      item.append(open)
      return item
    })
    recentList.replaceChildren(...items)
    recentSection.hidden = items.length === 0
  }

  function rememberSpreadsheet(id, title) {
    recent = [{id, title}, ...recent.filter(entry => entry.id !== id)].slice(0, recentLimit)
    try {
      window.localStorage.setItem(recentKey, JSON.stringify(recent))
    } catch {
      // The list remains usable in this tab when browser storage is unavailable.
    }
    showRecent()
  }

  function selectedDiscovered() {
    return [...discoveryList.querySelectorAll("input:checked")].map(input => input.value)
  }

  function showDiscovered(found, unchecked = new Set()) {
    discovered = found
    const items = [...found].map(([id, {name}]) => {
      const item = document.createElement("li")
      const label = document.createElement("label")
      label.className = "flex items-start gap-2"
      const input = document.createElement("input")
      input.type = "checkbox"
      input.value = id
      input.checked = !unchecked.has(id)
      input.className = "mt-0.5 size-4 shrink-0 accent-teal-700"
      const text = document.createElement("span")
      text.className = "break-words"
      text.textContent = name
      label.append(input, text)
      item.append(label)
      return item
    })
    discoveryList.replaceChildren(...items)
    addDiscovered.hidden = found.size === 0
    addDiscovered.disabled = selectedDiscovered().length === 0
  }

  discoveryList.addEventListener("change", () => {
    addDiscovered.disabled = selectedDiscovered().length === 0
  })

  async function loadDiscovered(roster, alreadyListed, {id, token}, signal, reset) {
    const unchecked = reset ? new Set() : new Set(
      [...discoveryList.querySelectorAll("input:not(:checked)")].map(input => input.value)
    )
    showDiscovered(new Map())
    discovery.hidden = roster.size === 0
    if (!roster.size) return

    discoveryStatus.textContent = "Looking for participants through member links…"
    const {found, unreadable} = await discoverMembers(id, roster, memberId =>
      readMemberSpreadsheet(memberId, token, {apiKey, signal, range: `'${membersTitle}'!A:C`}), signal
    )
    if (signal.aborted) return

    for (const memberId of alreadyListed) found.delete(memberId)
    showDiscovered(found, unchecked)
    const result = found.size ? "" : "No new participants found."
    const skipped = unreadable ? `Could not read ${unreadable} linked Members ${unreadable === 1 ? "tab" : "tabs"}.` : ""
    discoveryStatus.textContent = [result, skipped].filter(Boolean).join(" ")
  }

  function selectParticipant(id) {
    activeParticipant = id
    ownPane.classList.toggle("hidden", Boolean(id))
    ownParticipant.setAttribute("aria-pressed", String(!id))
    for (const [memberId, member] of members) {
      member.pane.classList.toggle("hidden", memberId !== id)
      member.button.setAttribute("aria-pressed", String(memberId === id))
    }
  }

  ownParticipant.addEventListener("click", () => selectParticipant())

  function updateGroupChart() {
    groupChartSection.hidden = members.size === 0
    const participants = [{name: "You", color: "#0d9488", entries: ownEntries}]
    for (const [index, member] of Array.from(members.values()).entries()) {
      const color = memberColors[index] ?? `hsl(${(index * 137.508) % 360} 70% 43%)`
      participants.push({name: member.name, color, entries: member.entries ?? []})
    }
    groupChart.updateSeries(participants)
  }

  async function loadMember(member, token, signal, {fromPicker = false} = {}) {
    member.status.textContent = "Loading weigh-ins…"
    member.authorize.hidden = true
    try {
      const spreadsheet = await readMemberSpreadsheet(member.id, token, {
        apiKey: fromPicker ? undefined : apiKey,
        signal,
      })
      if (signal.aborted) return

      const tab = findTab(spreadsheet, weighInsTitle)
      const issue = tab ? headerIssue(tab, weighInsTitle, weighInsHeaders) : "This spreadsheet has no Weigh-ins tab."
      member.status.textContent = issue ?? ""
      if (issue) return

      member.data.hidden = false
      const data = readWeighIns(tab)
      member.panel.update(data)
      member.entries = data.entries
      updateGroupChart()
    } catch (error) {
      if (signal.aborted) return

      const accessDenied = needsSpreadsheetAccess(error)
      member.authorize.hidden = !accessDenied
      member.status.textContent = accessDenied
        ? "Choose this member’s shared spreadsheet to give the app access."
        : error.status === 400
          ? "Could not read the Weigh-ins tab. Check that the shared spreadsheet has a tab named Weigh-ins."
          : "Could not load these weigh-ins. Reselect your spreadsheet to try again."
    }
  }

  function showMembers(spreadsheet, reset = false) {
    const tab = findTab(spreadsheet, membersTitle)
    const roster = tab && !weighInsIssue(spreadsheet) && !headerIssue(tab, membersTitle, membersHeaders)
      ? memberRows(tab, selected.id)
      : new Map()
    if (!reset && roster.size === members.size &&
        Array.from(roster).every(([id, {name}]) => members.get(id)?.name === name)) return

    memberLoad.abort()
    memberLoad = new AbortController()
    const signal = memberLoad.signal
    for (const member of members.values()) member.panel.destroy()
    members = new Map()
    memberPanes.replaceChildren()
    participantButtons.replaceChildren()

    for (const [id, {name}] of roster) {
      const pane = memberTemplate.content.firstElementChild.cloneNode(true)
      const memberButton = ownParticipant.cloneNode(true)
      memberButton.removeAttribute("id")
      memberButton.textContent = name
      pane.id = `member-weigh-ins-${id}`
      memberButton.setAttribute("aria-controls", pane.id)
      pane.querySelector("[data-participant-name]").textContent = name
      const member = {
        id, name, pane, button: memberButton,
        status: pane.querySelector("[data-participant-status]"),
        authorize: pane.querySelector("[data-authorize-member]"),
        data: pane.querySelector("[data-participant-data]"),
        panel: createWeighInPanel(pane),
      }
      members.set(id, member)
      memberButton.addEventListener("click", () => selectParticipant(id))
      member.authorize.addEventListener("click", () => requestPicker(member))
      participantButtons.append(memberButton)
      memberPanes.append(pane)
      loadMember(member, selected.token, signal)
    }

    participantSwitcher.hidden = members.size === 0
    selectParticipant(!reset && members.has(activeParticipant) ? activeParticipant : undefined)
    updateGroupChart()
    if (reset) discoveryResult.textContent = ""
    loadDiscovered(roster, tab ? memberLinkIds(tab) : new Set(), selected, signal, reset)
  }

  function showSpreadsheet(spreadsheet) {
    title.textContent = spreadsheet.properties.title
    selection.hidden = false
    setup.hidden = !emptyTab(spreadsheet)

    const issue = weighInsIssue(spreadsheet)
    const membersTab = findTab(spreadsheet, membersTitle)
    const membersValid = Boolean(membersTab && !headerIssue(membersTab, membersTitle, membersHeaders))
    showValidation(weighInsCheck, !issue)
    showValidation(membersCheck, membersValid)
    addMember.hidden = Boolean(issue) || !membersValid
    weighIns.hidden = Boolean(issue)
    ownPane.hidden = Boolean(issue)
    if (issue) return

    const data = readWeighIns(findTab(spreadsheet, weighInsTitle))
    ownEntries = data.entries
    ownPanel.update(data)
    updateGroupChart()
  }

  function ready(message = "") {
    status.textContent = message
    button.disabled = false
    setup.disabled = false
  }

  form.addEventListener("submit", async event => {
    event.preventDefault()
    if (!selected || weighIns.hidden || button.disabled || save.disabled) return

    const fields = new FormData(form)
    const date = isoDate(fields.get("date"))
    const weight = decimalWeight(fields.get("weight"))
    if (!date || weight === undefined) {
      saveMessage.textContent = "Enter a valid date and a positive weight, such as 87,5 or 87.5."
      return
    }

    const {id, token} = selected
    ownPanel.selectView("numbers")
    button.disabled = true
    save.disabled = true
    saveMessage.textContent = "Checking spreadsheet…"
    let canRetry = true

    try {
      const spreadsheet = await readSpreadsheet(id, token)
      const issue = weighInsIssue(spreadsheet)
      if (issue) {
        showSpreadsheet(spreadsheet)
        status.textContent = issue
        return
      }

      const {sheetId} = findTab(spreadsheet, weighInsTitle).properties
      saveMessage.textContent = "Saving weigh-in…"
      canRetry = false
      const response = await appendRow(id, token, sheetId, [
        {stringValue: date},
        {numberValue: weight},
      ])
      if (response.status === 401 || response.status === 403) {
        saveMessage.textContent = response.status === 401
          ? "Google access expired. Reselect the spreadsheet to reconnect."
          : "Google denied the update. Check that you have edit access and reselect the spreadsheet."
        return
      }
      if (!response.ok) throw new Error("Sheets update failed")

      form.reset()
      try {
        const updatedSpreadsheet = await readSpreadsheet(id, token)
        showSpreadsheet(updatedSpreadsheet)
        showMembers(updatedSpreadsheet)
        status.textContent = spreadsheetStatus(updatedSpreadsheet)
        saveMessage.textContent = "Weigh-in saved."
        canRetry = true
      } catch {
        saveMessage.textContent = "Weigh-in saved. Reselect the spreadsheet to refresh the list."
      }
    } catch {
      saveMessage.textContent = canRetry
        ? "The spreadsheet could not be checked. Try again."
        : "Google did not confirm the save. Reselect the spreadsheet and check the list before trying again."
    } finally {
      button.disabled = false
      save.disabled = !canRetry
    }
  })

  addMember.addEventListener("click", () => {
    if (!selected || button.disabled) return

    memberForm.reset()
    memberMessage.textContent = ""
    memberDialog.showModal()
  })

  memberCancel.addEventListener("click", () => memberDialog.close())
  memberDialog.addEventListener("cancel", event => {
    if (memberSave.disabled) event.preventDefault()
  })

  memberForm.addEventListener("submit", async event => {
    event.preventDefault()
    if (!selected || button.disabled || memberSave.disabled) return

    const fields = new FormData(memberForm)
    const name = fields.get("participant_name").trim()
    const link = fields.get("spreadsheet_url").trim()
    const linkedId = linkedSpreadsheetId(link)
    if (!name || !linkedId || linkedId === selected.id) {
      memberMessage.textContent = !name
        ? "Enter the participant’s name."
        : linkedId ? "Use the participant’s spreadsheet link. This link is for the current spreadsheet."
          : "Paste a Google Sheets sharing link."
      return
    }

    const {id, token} = selected
    button.disabled = true
    memberSave.disabled = true
    memberCancel.disabled = true
    memberMessage.textContent = "Checking Members…"
    let writing = false

    try {
      const spreadsheet = await readSpreadsheet(id, token)
      const members = findTab(spreadsheet, membersTitle)
      const issue = weighInsIssue(spreadsheet) || (members
        ? headerIssue(members, membersTitle, membersHeaders)
        : "The Members tab is missing. Reselect the spreadsheet to set it up.")
      if (issue) {
        memberMessage.textContent = issue
        return
      }

      if (memberLinkIds(members).has(linkedId)) {
        memberMessage.textContent = "This spreadsheet is already in Members."
        return
      }

      writing = true
      memberMessage.textContent = "Adding member…"
      const response = await appendRow(id, token, members.properties.sheetId, [
        {stringValue: ""},
        {stringValue: name},
        {stringValue: link},
      ])
      if (response.status === 401 || response.status === 403) {
        memberMessage.textContent = response.status === 401
          ? "Google access expired. Close this dialog and reselect the spreadsheet."
          : "Google denied the update. Check that you have edit access to this spreadsheet."
        return
      }
      if (!response.ok) throw new Error("Sheets update failed")

      memberDialog.close()
      status.textContent = `${name} added to Members.`
      try {
        showMembers(await readSpreadsheet(id, token))
      } catch {
        status.textContent = `${name} was added. Reselect your spreadsheet to refresh the member list.`
      }
    } catch {
      memberMessage.textContent = writing
        ? "Google did not confirm the save. Check the Members tab before trying again."
        : "The spreadsheet could not be checked. Try again."
    } finally {
      button.disabled = false
      memberSave.disabled = false
      memberCancel.disabled = false
    }
  })

  addDiscovered.addEventListener("click", async () => {
    if (!selected || button.disabled || addDiscovered.disabled) return

    const chosen = selectedDiscovered()
    const {id, token} = selected
    button.disabled = true
    addDiscovered.disabled = true
    discoveryList.inert = true
    discoveryResult.textContent = "Checking Members…"
    let writing = false

    try {
      const spreadsheet = await readSpreadsheet(id, token)
      const membersTab = findTab(spreadsheet, membersTitle)
      const issue = weighInsIssue(spreadsheet) || (membersTab
        ? headerIssue(membersTab, membersTitle, membersHeaders)
        : "The Members tab is missing. Reselect the spreadsheet to set it up.")
      if (issue) {
        discoveryResult.textContent = issue
        return
      }

      const alreadyListed = memberLinkIds(membersTab)
      const toAdd = chosen.filter(memberId => discovered.has(memberId) && !alreadyListed.has(memberId))
      if (!toAdd.length) {
        discoveryResult.textContent = "The selected participants are already in Members."
        showMembers(spreadsheet)
        return
      }

      const rows = toAdd.map(memberId => {
        const {name, link} = discovered.get(memberId)
        return [{stringValue: ""}, {stringValue: name}, {stringValue: link}]
      })
      writing = true
      discoveryResult.textContent = "Adding participants…"
      const response = await appendRows(id, token, membersTab.properties.sheetId, rows)
      if (response.status === 401 || response.status === 403) {
        discoveryResult.textContent = response.status === 401
          ? "Google access expired. Reselect the spreadsheet to reconnect."
          : "Google denied the update. Check that you have edit access to this spreadsheet."
        return
      }
      if (!response.ok) throw new Error("Sheets update failed")

      const added = `Added ${toAdd.length} ${toAdd.length === 1 ? "participant" : "participants"} to Members.`
      discoveryResult.textContent = added
      for (const input of discoveryList.querySelectorAll("input:checked")) {
        if (!toAdd.includes(input.value)) continue
        discovered.delete(input.value)
        input.closest("li").remove()
      }
      addDiscovered.hidden = discovered.size === 0
      try {
        showMembers(await readSpreadsheet(id, token))
      } catch {
        discoveryResult.textContent = `${added} Reselect your spreadsheet to refresh the member views.`
      }
    } catch {
      discoveryResult.textContent = writing
        ? "Google did not confirm the save. Check the Members tab before trying again."
        : "The spreadsheet could not be checked. Try again."
    } finally {
      button.disabled = false
      discoveryList.inert = false
      addDiscovered.disabled = selectedDiscovered().length === 0
    }
  })

  setup.addEventListener("click", async () => {
    if (!selected || setup.hidden || button.disabled) return

    const {id, token, sheetId} = selected
    if (!window.confirm(`Set up "${title.textContent}"? This renames its empty tab to Weigh-ins, adds the Date and Weight (kg) headers, and creates a Members tab.`)) return

    button.disabled = true
    setup.disabled = true
    status.textContent = "Checking spreadsheet…"

    try {
      const spreadsheet = await readSpreadsheet(id, token)
      const tab = emptyTab(spreadsheet)
      if (!tab || tab.sheetId !== sheetId) {
        showSpreadsheet(spreadsheet)
        setup.hidden = true
        ready("The spreadsheet changed. Choose it again to review it before setup.")
        return
      }

      status.textContent = "Setting up spreadsheet…"
      const response = await updateSpreadsheet(id, token, [
        {updateSheetProperties: {properties: {sheetId, title: weighInsTitle}, fields: "title"}},
        writeHeaders(sheetId, weighInsHeaders),
      ])
      if (response.status === 403) {
        ready("Google denied the update. Check that you have edit access and try again.")
        return
      }
      if (response.status === 401) {
        setup.hidden = true
        ready("Google access expired. Choose the spreadsheet again to reconnect.")
        return
      }
      if (!response.ok) throw new Error("Sheets update failed")

      await openSpreadsheet(id, token, await readSpreadsheet(id, token))
    } catch {
      ready("Setup could not be confirmed. Choose the spreadsheet again to check its current layout.")
      setup.hidden = true
    }
  })

  async function openSpreadsheet(id, token, spreadsheet) {
    showSpreadsheet(spreadsheet)
    showMembers(spreadsheet, true)
    const issue = weighInsIssue(spreadsheet)
    if (!issue) rememberSpreadsheet(id, spreadsheet.properties.title)
    if (issue || findTab(spreadsheet, membersTitle)) {
      ready(spreadsheetStatus(spreadsheet))
      return
    }

    try {
      const usedIds = new Set(spreadsheet.sheets.map(({properties}) => properties.sheetId))
      let sheetId = 0
      while (usedIds.has(sheetId)) sheetId += 1

      status.textContent = "Creating Members tab…"
      const response = await updateSpreadsheet(id, token, [
        {addSheet: {properties: {sheetId, title: membersTitle}}},
        writeHeaders(sheetId, membersHeaders),
      ])
      if (response.status === 403) {
        ready("Google denied creation of the Members tab. Check that you have edit access, then reselect the spreadsheet.")
        return
      }
      if (!response.ok) throw new Error("Sheets update failed")

      const updatedSpreadsheet = await readSpreadsheet(id, token)
      showSpreadsheet(updatedSpreadsheet)
      showMembers(updatedSpreadsheet)
      ready(spreadsheetStatus(updatedSpreadsheet))
    } catch {
      ready("Members setup could not be confirmed. Choose the spreadsheet again to check its current layout.")
    }
  }

  async function openSelectedSpreadsheet(id, token, fromRecent = false) {
    status.textContent = "Reading spreadsheet…"
    try {
      const spreadsheet = await readSpreadsheet(id, token)
      if (selected?.id !== id) {
        form.reset()
        ownPanel.resetView()
      }
      selected = {id, token, sheetId: emptyTab(spreadsheet)?.sheetId}
      save.disabled = false
      saveMessage.textContent = ""
      await openSpreadsheet(id, token, spreadsheet)
    } catch {
      ready(fromRecent
        ? "Could not reopen this spreadsheet. Use Choose spreadsheet to reconnect or pick another log."
        : "The spreadsheet could not be read. Choose it again to retry.")
    }
  }

  try {
    await Promise.all([loadScript("https://accounts.google.com/gsi/client"), loadPicker()])
    const {picker, accounts} = window.google
    const mimeType = "application/vnd.google-apps.spreadsheet"
    let pickerMember
    let recentTarget

    function finishPicker(message = "") {
      recentTarget = undefined
      if (pickerMember) {
        pickerMember.status.textContent = message
        pickerMember.authorize.disabled = false
        pickerMember = undefined
        button.disabled = false
      } else {
        ready(message)
      }
    }

    const client = accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      login_hint: googleSubject,
      error_callback: () => finishPicker("Google authorization did not complete. Try again."),
      callback: async response => {
        if (!response.access_token || !accounts.oauth2.hasGrantedAllScopes(response, scope)) {
          finishPicker("Spreadsheet access was not granted. Try again.")
          return
        }

        if (recentTarget) {
          const {id} = recentTarget
          recentTarget = undefined
          const member = members.get(id)
          if (member) {
            await loadMember(member, response.access_token, memberLoad.signal, {fromPicker: true})
            selectParticipant(id)
            ready(`Viewing ${member.name}’s weigh-ins.`)
          } else {
            await openSelectedSpreadsheet(id, response.access_token, true)
          }
          return
        }

        const view = new picker.DocsView(picker.ViewId.SPREADSHEETS)
          .setMimeTypes(mimeType)
          .setMode(picker.DocsViewMode.LIST)

        try {
          new picker.PickerBuilder()
            .addView(view)
            .setSelectableMimeTypes(mimeType)
            .setDeveloperKey(apiKey)
            .setAppId(projectNumber)
            .setOrigin(window.location.origin)
            .setOAuthToken(response.access_token)
            .setCallback(async (result) => {
              if (result.action === picker.Action.CANCEL) {
                finishPicker("Spreadsheet selection cancelled.")
                return
              }
              if (result.action !== picker.Action.PICKED) return

              const id = result.docs[0].id
              const token = response.access_token
              if (pickerMember || members.has(id)) {
                if (pickerMember && pickerMember.id !== id) {
                  finishPicker(`Choose the spreadsheet shared by ${pickerMember.name}.`)
                  return
                }

                const member = pickerMember ?? members.get(id)
                await loadMember(member, token, memberLoad.signal, {fromPicker: true})
                selectParticipant(id)
                finishPicker(pickerMember ? member.status.textContent : `Viewing ${member.name}’s weigh-ins.`)
                return
              }

              await openSelectedSpreadsheet(id, token)
            })
            .build()
            .setVisible(true)
          if (pickerMember) {
            pickerMember.status.textContent = `Choose the spreadsheet shared by ${pickerMember.name}.`
          } else {
            status.textContent = "Choose a Google spreadsheet."
          }
        } catch {
          finishPicker("Google Picker could not open. Try again.")
        }
      },
    })

    requestPicker = (member, entry) => {
      if (button.disabled) return

      pickerMember = member
      recentTarget = entry
      button.disabled = true
      const progress = member?.status ?? status
      if (member) member.authorize.disabled = true
      progress.textContent = "Waiting for Google authorization…"
      try {
        client.requestAccessToken({prompt: ""})
      } catch {
        finishPicker("Google authorization could not start. Try again.")
      }
    }
    button.addEventListener("click", () => requestPicker())
    showRecent()
    ready()
  } catch {
    status.textContent = "Google Picker could not load. Refresh the page to try again."
  }
}

const container = document.getElementById("spreadsheet-picker")
if (container) initialize(container)
