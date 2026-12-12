# Notes Hub

A shared academic library organised by year and semester. Visitors can browse and download notes. Only the owner can upload files or change the library. Set OWNER_KEY_SHA256 to the hexadecimal SHA-256 digest of a private owner key, then enter the original key under Owner sign in. Refreshing or signing out ends the browser session. Without a configured digest the library is read-only. A fresh installation starts empty.

## Run locally

Install Node.js 22.13 or later with the built-in SQLite module enabled. From the project directory, run:

    npm install
    npm start

Open http://localhost:3000. Express serves the frontend directly. Set `PORT` to change the listening port. Node may print an experimental SQLite warning on some versions.

## Storage

The default data directory is the project root. Set `DATA_DIR` to an absolute path to move both `notes.sqlite` and `uploads/`. Use a dedicated directory and run one application instance per data directory. Files have random storage names. Downloads retain their original filenames.

Deleting a year removes its semesters and notes. Deleting a semester removes its notes. Both operations remove the associated uploaded files. To back up, stop the process and copy the whole data directory, including any SQLite sidecar files.

## Deploy on Vercel

Connect a private Vercel Blob store to the production project and deploy with the Express preset. The project uses the supplied `BLOB_READ_WRITE_TOKEN`. Each API request opens a temporary SQLite copy of the library index. Writes commit a new snapshot to Blob with a version check. A conflicting edit returns HTTP 409 and can be retried. Files transfer directly between the browser and private storage using short-lived signed URLs.

## Deploy on Render

1. Push the project to a Git repository and create a Render Node web service from that repository.
2. Set the build command to `npm ci` and the start command to `npm start`. Select a Node version that satisfies the package engine requirement.
3. Choose an instance that supports persistent disks. Mount a persistent disk at `/var/data` and set `DATA_DIR=/var/data`.
4. Deploy a single instance. Express reads Render’s assigned `PORT`. Open the service URL and create the first year folder.
5. Upload a small note, restart the service, and download the note again to verify persistence.

A persistent disk is required for both the SQLite database and uploaded files to survive redeployments. See [Render persistent disks](https://render.com/docs/disks).
