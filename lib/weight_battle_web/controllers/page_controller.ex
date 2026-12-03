defmodule WeightBattleWeb.PageController do
  use WeightBattleWeb, :controller

  def home(conn, _params) do
    client_id = Application.get_env(:weight_battle, :google_client_id)
    signed_in? = is_binary(client_id) and get_session(conn, :google_client_id) == client_id
    nonce = Base.url_encode64(:crypto.strong_rand_bytes(32), padding: false)

    conn
    |> put_resp_header("cross-origin-opener-policy", "same-origin-allow-popups")
    |> put_resp_header("cache-control", "no-store")
    |> put_session(:google_nonce, nonce)
    |> render(:home,
      client_id: client_id,
      signed_in?: signed_in?,
      nonce: nonce,
      picker_api_key: Application.get_env(:weight_battle, :google_picker_api_key),
      google_project_number: Application.get_env(:weight_battle, :google_project_number)
    )
  end

  def sign_in(conn, params) do
    client_id = Application.get_env(:weight_battle, :google_client_id)
    nonce = get_session(conn, :google_nonce)
    conn = delete_session(conn, :google_nonce)

    case WeightBattle.GoogleIdentity.verify(params["credential"], client_id, nonce) do
      :ok ->
        conn
        |> configure_session(renew: true)
        |> clear_session()
        |> put_session(:google_client_id, client_id)
        |> redirect(to: ~p"/")

      :error ->
        conn
        |> put_flash(:error, "Google sign-in could not be verified. Please try again.")
        |> redirect(to: ~p"/")
    end
  end

  def sign_out(conn, _params) do
    conn
    |> configure_session(drop: true)
    |> redirect(to: ~p"/")
  end
end
