defmodule WeightBattleWeb.PageController do
  use WeightBattleWeb, :controller

  def home(conn, _params) do
    render(conn, :home)
  end
end
