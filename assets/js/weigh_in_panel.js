import {createWeighInChart} from "./weigh_in_chart"

const formatWeight = new Intl.NumberFormat(undefined, {maximumFractionDigits: 10})

export function createWeighInPanel(panel) {
  const numbersPanel = panel.querySelector("[data-numbers-panel]")
  const chartPanel = panel.querySelector("[data-chart-panel]")
  const numbersView = panel.querySelector("[data-numbers-view]")
  const chartView = panel.querySelector("[data-chart-view]")
  const viewport = panel.querySelector("[data-weigh-ins-viewport]")
  const rows = panel.querySelector("[data-weigh-ins-rows]")
  const message = panel.querySelector("[data-weigh-ins-message]")
  const chart = createWeighInChart(
    panel.querySelector("[data-chart-canvas]"),
    panel.querySelector("[data-chart-empty]")
  )
  let activeView
  let scrollPending = false

  function scrollToLatest() {
    if (!scrollPending || viewport.clientHeight === 0) return

    viewport.scrollTop = viewport.scrollHeight
    scrollPending = false
  }

  const observer = new ResizeObserver(scrollToLatest)
  observer.observe(viewport)

  function selectView(view) {
    activeView = view
    const showChart = view === "chart"
    numbersView.setAttribute("aria-pressed", String(!showChart))
    chartView.setAttribute("aria-pressed", String(showChart))
    numbersPanel.classList.toggle("hidden", showChart)
    chartPanel.classList.toggle("hidden", !showChart)
  }

  numbersView.addEventListener("click", () => selectView("numbers"))
  chartView.addEventListener("click", () => selectView("chart"))

  function update({entries, invalidCount}) {
    selectView(activeView ?? (entries.length ? "chart" : "numbers"))
    chart.update(entries)

    const items = entries.map(({date, weight}) => {
      const row = document.createElement("tr")
      row.insertCell().textContent = date
      row.insertCell().textContent = formatWeight.format(weight)
      return row
    })
    rows.replaceChildren(...items)
    viewport.hidden = entries.length === 0
    scrollPending = entries.length > 0
    scrollToLatest()
    message.textContent = invalidCount
      ? `${invalidCount} ${invalidCount === 1 ? "row was" : "rows were"} skipped. Check the dates and weights in the spreadsheet.`
      : entries.length ? "" : "No weigh-ins yet."
  }

  return {
    update,
    selectView,
    resetView: () => { activeView = undefined },
    destroy: () => {
      observer.disconnect()
      chart.destroy()
    },
  }
}
