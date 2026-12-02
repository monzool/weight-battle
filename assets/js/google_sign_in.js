const form = document.getElementById("google-sign-in-form")

if (form) {
  const message = document.getElementById("google-sign-in-message")
  const client = document.createElement("script")
  client.src = "https://accounts.google.com/gsi/client"
  client.async = true
  client.referrerPolicy = "no-referrer-when-downgrade"
  client.addEventListener("load", () => {
    const identity = window.google.accounts.id
    identity.initialize({
      client_id: form.dataset.clientId,
      nonce: form.dataset.nonce,
      callback: ({credential}) => {
        form.elements.namedItem("credential").value = credential
        form.requestSubmit()
      },
    })
    identity.renderButton(document.getElementById("google-sign-in-button"), {
      theme: "outline",
      size: "large",
    })
    message.textContent = ""
  })
  client.addEventListener("error", () => {
    message.textContent = "Google sign-in could not load. Refresh the page to try again."
  })
  document.head.append(client)
}
