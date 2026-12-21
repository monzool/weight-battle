const day = 86_400_000
const dateLabel = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
})
const weightLabel = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2})

export function createWeighInChart(canvas, emptyMessage, legend) {
  let series = []
  const context = canvas.getContext("2d")

  function draw() {
    const {width, height} = canvas.getBoundingClientRect()
    if (!context || width < 100 || height < 100 || series.length === 0) return

    const scale = window.devicePixelRatio || 1
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    context.setTransform(scale, 0, 0, scale, 0, 0)
    context.font = "12px system-ui, sans-serif"

    let minWeight = series[0].points[0].weight
    let maxWeight = minWeight
    let start = series[0].points[0].time
    let end = start
    for (const {points} of series) {
      start = Math.min(start, points[0].time)
      end = Math.max(end, points.at(-1).time)
      for (const {weight} of points) {
        minWeight = Math.min(minWeight, weight)
        maxWeight = Math.max(maxWeight, weight)
      }
    }

    const padding = Math.max(0.25, (maxWeight - minWeight) * 0.1)
    const bottomWeight = Math.max(0, minWeight - padding)
    const topWeight = maxWeight + padding
    const gridLabels = Array.from({length: 5}, (_, index) =>
      weightLabel.format(topWeight - index * (topWeight - bottomWeight) / 4)
    )
    const left = Math.max(...gridLabels.map(label => context.measureText(label).width)) + 12
    const right = width - 8
    const top = 24
    const bottom = height - 31
    const span = end - start

    const x = time => span ? left + (time - start) / span * (right - left) : (left + right) / 2
    const y = weight => bottom - (weight - bottomWeight) / (topWeight - bottomWeight) * (bottom - top)

    context.fillStyle = "#71717a"
    context.fillText("kg", 0, 12)
    context.textAlign = "right"
    context.textBaseline = "middle"
    context.strokeStyle = "rgba(113, 113, 122, 0.32)"

    for (const [index, label] of gridLabels.entries()) {
      const lineY = top + index / 4 * (bottom - top)
      context.fillText(label, left - 8, lineY)
      context.beginPath()
      context.moveTo(left, lineY)
      context.lineTo(right, lineY)
      context.stroke()
    }

    const labelIntervals = Math.min(Math.floor(span / day), width >= 440 ? 4 : 2)
    context.textBaseline = "top"
    for (let index = 0; index <= labelIntervals; index += 1) {
      const time = labelIntervals
        ? start + Math.round(index / labelIntervals * span / day) * day
        : start
      context.textAlign = !labelIntervals ? "center" : index === 0 ? "left" :
        index === labelIntervals ? "right" : "center"
      context.fillText(dateLabel.format(time), x(time), bottom + 10)
    }

    context.lineWidth = 2.5
    context.lineJoin = "round"
    for (const {points, color} of series) {
      context.strokeStyle = color
      context.fillStyle = color
      context.beginPath()
      context.moveTo(x(points[0].time), y(points[0].weight))
      for (const {time, weight} of points.slice(1)) context.lineTo(x(time), y(weight))
      context.stroke()

      if (points.length <= 60) {
        for (const {time, weight} of points) {
          context.beginPath()
          context.arc(x(time), y(weight), 3.5, 0, 2 * Math.PI)
          context.fill()
        }
      }
    }
  }

  const observer = new ResizeObserver(draw)
  observer.observe(canvas)

  function update(entries) {
    updateSeries([{entries, color: "#0d9488"}])
  }

  function updateSeries(participants) {
    series = participants.filter(({entries}) => entries.length).map(({entries, name, color}) => {
      const points = entries.map(({date, weight}) => ({time: Date.parse(date), weight}))
      points.sort((a, b) => a.time - b.time)
      return {points, name, color}
    })
    canvas.hidden = series.length === 0
    emptyMessage.hidden = series.length > 0

    if (legend) {
      const items = series.map(({name, color}) => {
        const item = document.createElement("li")
        item.className = "flex min-w-0 items-center gap-2"
        const swatch = document.createElement("span")
        swatch.className = "h-1 w-6 shrink-0 rounded-full"
        swatch.style.backgroundColor = color
        swatch.setAttribute("aria-hidden", "true")
        const label = document.createElement("span")
        label.className = "break-all"
        label.textContent = name
        item.append(swatch, label)
        return item
      })
      legend.replaceChildren(...items)
      legend.hidden = series.length === 0
    }

    if (!series.length) return

    const summaries = series.map(({points, name}) => {
      const latest = points.at(-1)
      return `${name ? `${name}: ` : ""}${points.length} weigh-ins, latest ${weightLabel.format(latest.weight)} kilograms on ${dateLabel.format(latest.time)}.`
    })
    canvas.setAttribute("aria-label", `Weight over time. ${summaries.join(" ")}`)
    draw()
  }

  return {update, updateSeries, destroy: () => observer.disconnect()}
}
