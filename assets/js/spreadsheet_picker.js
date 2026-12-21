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

async function readSpreadsheet(id, token) {
  const url = new URL(spreadsheetUrl(id))
  url.searchParams.set(
    "fields",
    "properties(title),sheets(properties(sheetId,title,sheetType),data(rowData(values(userEnteredValue,effectiveValue))))"
  )
  const response = await fetch(url, {
    headers: {Authorization: `Bearer ${token}`},
  })
  if (!response.ok) throw new Error("Sheets request failed")
  return response.json()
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

function weighInsStatus(spreadsheet) {
  const tab = spreadsheet.sheets?.find(({properties}) => properties.title === weighInsTitle)
  if (!tab) {
    return emptyTab(spreadsheet)
      ? "No Weigh-ins tab found. Set up this empty spreadsheet or choose another."
      : "No Weigh-ins tab found. Add a tab named Weigh-ins or choose another spreadsheet."
  }
  if (tab.properties.sheetType !== "GRID") {
    return "The Weigh-ins tab must be a regular sheet. Choose another spreadsheet."
  }

  const cells = tab.data?.[0]?.rowData?.[0]?.values ?? []
  const incorrectHeaders = weighInsHeaders.flatMap((header, index) =>
    cells[index]?.effectiveValue?.stringValue === header ? [] : [`${["A1", "B1"][index]} to “${header}”`]
  )

  return incorrectHeaders.length
    ? `In Weigh-ins, set ${incorrectHeaders.join(" and ")}, or choose another spreadsheet.`
    : "Weigh-ins layout is valid."
}

async function setUpSpreadsheet(id, token, sheetId) {
  const values = weighInsHeaders.map(stringValue => ({userEnteredValue: {stringValue}}))

  return fetch(`${spreadsheetUrl(id)}:batchUpdate`, {
    method: "POST",
    headers: {Authorization: `Bearer ${token}`, "Content-Type": "application/json"},
    body: JSON.stringify({
      requests: [
        {updateSheetProperties: {properties: {sheetId, title: weighInsTitle}, fields: "title"}},
        {
          updateCells: {
            start: {sheetId, rowIndex: 0, columnIndex: 0},
            rows: [{values}],
            fields: "userEnteredValue",
          },
        },
      ],
    }),
  })
}

async function initialize(container) {
  const button = document.getElementById("choose-spreadsheet")
  const status = document.getElementById("spreadsheet-picker-status")
  const selection = document.getElementById("spreadsheet-selection")
  const title = document.getElementById("spreadsheet-title")
  const tabs = document.getElementById("spreadsheet-tabs")
  const setup = document.getElementById("setup-spreadsheet")
  const {clientId, apiKey, projectNumber} = container.dataset
  const scope = "https://www.googleapis.com/auth/drive.file"
  let selected

  function showSpreadsheet(spreadsheet) {
    const tabItems = (spreadsheet.sheets ?? []).map(({properties}) => {
      const item = document.createElement("li")
      item.textContent = properties.title
      return item
    })
    title.textContent = spreadsheet.properties.title
    tabs.replaceChildren(...tabItems)
    selection.hidden = false
    setup.hidden = !emptyTab(spreadsheet)
  }

  function ready(message = "") {
    status.textContent = message
    button.disabled = false
    setup.disabled = false
  }

  setup.addEventListener("click", async () => {
    if (!selected || setup.hidden || button.disabled) return

    const {id, token, sheetId} = selected
    if (!window.confirm(`Set up "${title.textContent}"? This renames its empty tab to Weigh-ins and adds Date and Weight (kg) in A1:B1.`)) return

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
      const response = await setUpSpreadsheet(id, token, sheetId)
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

      tabs.firstElementChild.textContent = weighInsTitle
      setup.hidden = true
      ready("Spreadsheet set up. The Weigh-ins tab is ready.")
    } catch {
      ready("Setup could not be confirmed. Choose the spreadsheet again to check its current layout.")
      setup.hidden = true
    }
  })

  try {
    await Promise.all([loadScript("https://accounts.google.com/gsi/client"), loadPicker()])
    const {picker, accounts} = window.google
    const mimeType = "application/vnd.google-apps.spreadsheet"
    const client = accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      error_callback: () => ready("Google authorization did not complete. Try again."),
      callback: (response) => {
        if (!response.access_token || !accounts.oauth2.hasGrantedAllScopes(response, scope)) {
          ready("Spreadsheet access was not granted. Try again.")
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
                ready("Spreadsheet selection cancelled.")
                return
              }
              if (result.action !== picker.Action.PICKED) return

              status.textContent = "Reading spreadsheet…"
              try {
                const id = result.docs[0].id
                const token = response.access_token
                const spreadsheet = await readSpreadsheet(id, token)
                selected = {id, token, sheetId: emptyTab(spreadsheet)?.sheetId}
                showSpreadsheet(spreadsheet)
                ready(weighInsStatus(spreadsheet))
              } catch {
                ready("The spreadsheet could not be read. Choose it again to retry.")
              }
            })
            .build()
            .setVisible(true)
          status.textContent = "Choose a Google spreadsheet."
        } catch {
          ready("Google Picker could not open. Try again.")
        }
      },
    })

    button.addEventListener("click", () => {
      button.disabled = true
      setup.disabled = true
      status.textContent = "Waiting for Google authorization…"
      try {
        client.requestAccessToken({prompt: ""})
      } catch {
        ready("Google authorization could not start. Try again.")
      }
    })
    ready()
  } catch {
    status.textContent = "Google Picker could not load. Refresh the page to try again."
  }
}

const container = document.getElementById("spreadsheet-picker")
if (container) initialize(container)
