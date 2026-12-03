# Function
This package includes the Functions used for integration. See [Create a function in Azure from the command line](https://learn.microsoft.com/en-gb/azure/azure-functions/how-to-create-function-azure-cli) for adding new functions.

## About

The apps/function directory contains code for running and managing our Azure functions - serverless functions that we want our Azure cloud to run for various jobs including syncing CBOS api with our database and other various tasks considered external to the core application.

When run, Azure functions will run all code assigned to our 'app' object imported form @azure/functions. Remember this is separate to the app source code so you will need to run anything in here independently.

## Setup

To set up your local dev environment, firstly you will need to create some config files. In `/apps/function` copy `.env.example` to `.env` and fill in the values. The minimum required is:

```
LOG_LEVEL=debug
CBOS_FETCH_CASES_SCHEDULE='your_cronjob_schedule'
CBOS_API_URL=http://localhost:3000
OS_API_KEY=test_key
SQL_CONNECTION_STRING=<db-connection-string>
```

Ask a developer for the OSmaps api key and set your own desired cronjob schedule.

Optionally, to enable calendar events (Microsoft Graph, app-only) and case assignment emails, add:

```
GRAPH_CALENDAR_DISABLED=false
GRAPH_CLIENT_ID=<app-registration-client-id>
GRAPH_CLIENT_SECRET=<app-registration-client-secret>
GRAPH_TENANT_ID=<tenant-id>
GOV_NOTIFY_API_KEY=<notify-api-key>
GOV_NOTIFY_DISABLED=false
CBOS_URL=<manage-appeals-web-app-url>
GOV_NOTIFY_SCHEDULED_EVENT_TEMPLATE_ID=<template-id>
GOV_NOTIFY_SCHEDULED_EVENT_PROGRAMME_OFFICER_TEMPLATE_ID=<template-id>
GOV_NOTIFY_SCHEDULED_EVENT_CASE_OFFICER_TEMPLATE_ID=<template-id>
```

Set `GRAPH_CALENDAR_DISABLED=true` to turn off calendar integration without removing the Graph credentials.
The Graph settings deliberately don't use the `AZURE_*` names, so `DefaultAzureCredential` keeps using the function's managed identity.
The app registration needs the `Calendars.ReadWrite` and `User.Read.All` **application** permissions, with admin consent.
`Calendars.ReadWrite` is used to read inspectors' calendars and create events. `User.Read.All` is used to look up the inspector's (assigned in Manage Appeals) email and name in Entra ID for the scheduled event email.

Also create `local.settings.json` and ask a developer what should go inside. This is our Azure config.

Next you will need to install Azure and azurite on your machine. In your terminal:

* install azurite storage emulator with `npm install -g azurite`
* install azure-function-core-tools with `npm install -g azure-functions-core-tools@4`

## Running your Functions

Once you're set up you will need to make sure you are running:
* Run `azurite` in a temporary directory somewhere as a storage emulator
* Run `npm run api` in the appeals back office
* Run `npm run start` in `apps/function` to start the function(s)
* 