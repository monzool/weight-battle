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

async function readSpreadsheet(id, token) {
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`)
  url.searchParams.set("fields", "properties(title),sheets(properties(title))")
  const response = await fetch(url, {
    headers: {Authorization: `Bearer ${token}`},
  })
  if (!response.ok) throw new Error("Sheets request failed")
  return response.json()
}

async function initialize(container) {
  const button = document.getElementById("choose-spreadsheet")
  const status = document.getElementById("spreadsheet-picker-status")
  const selection = document.getElementById("spreadsheet-selection")
  const title = document.getElementById("spreadsheet-title")
  const tabs = document.getElementById("spreadsheet-tabs")
  const {clientId, apiKey, projectNumber} = container.dataset
  const scope = "https://www.googleapis.com/auth/drive.file"

  function ready(message = "") {
    status.textContent = message
    button.disabled = false
  }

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
                const spreadsheet = await readSpreadsheet(result.docs[0].id, response.access_token)
                const tabItems = (spreadsheet.sheets ?? []).map(({properties}) => {
                  const item = document.createElement("li")
                  item.textContent = properties.title
                  return item
                })
                title.textContent = spreadsheet.properties.title
                tabs.replaceChildren(...tabItems)
                selection.hidden = false
                ready("Spreadsheet opened.")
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
