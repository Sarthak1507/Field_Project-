"""Development entry point for the OEMS Flask application."""
import os

from app import create_app

app = create_app()

if __name__ == "__main__":
    app.run(host=os.getenv("OEMS_HOST", "127.0.0.1"), port=5000, debug=app.config["DEBUG"])
