// データのやりとり先(botのサーバー)。GitHub Pages から開いたときは Render のbotへ、
// botのサーバーや手元の確認用サーバーから開いたときは同じ場所へ。
window.DIA_API = (location.hostname === "localhost" || location.hostname === "127.0.0.1" || /\.onrender\.com$/.test(location.hostname))
  ? ""
  : "https://takayama-bot.onrender.com";
