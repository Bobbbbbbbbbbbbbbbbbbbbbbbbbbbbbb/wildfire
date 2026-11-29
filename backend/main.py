import threading
import location
import logic
import server

threading.Thread(target=logic.start, daemon=True).start()
threading.Thread(target=logic.telstra_check_loop, daemon=True).start()
location.start()

server.app.run(host="0.0.0.0", port=8080)