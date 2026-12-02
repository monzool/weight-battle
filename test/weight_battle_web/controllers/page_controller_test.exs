defmodule WeightBattleWeb.PageControllerTest do
  use WeightBattleWeb.ConnCase

  test "GET /", %{conn: conn} do
    conn = get(conn, ~p"/")
    assert html_response(conn, 200) =~ "Weight Battle"
  end

  test "renders sign-in when configured and rejects an invalid credential", %{conn: conn} do
    previous_client_id = Application.get_env(:weight_battle, :google_client_id)
    Application.put_env(:weight_battle, :google_client_id, "test.apps.googleusercontent.com")

    on_exit(fn ->
      Application.put_env(:weight_battle, :google_client_id, previous_client_id)
    end)

    conn = get(conn, ~p"/")
    assert html_response(conn, 200) =~ ~s(id="google-sign-in-form")

    conn =
      conn
      |> recycle()
      |> post(~p"/auth/google", %{"credential" => "invalid"})

    assert redirected_to(conn) == ~p"/"
    refute get_session(conn, :google_client_id)
    assert Phoenix.Flash.get(conn.assigns.flash, :error) =~ "could not be verified"
  end
end
