# ADvTECH Shuttle Tracker - Company Integration

## Architecture

- Users access the application through a web browser.
- Frontend: React and Vite.
- Backend: Node.js and Express.
- Identity: Microsoft Entra ID.
- Database: Microsoft SQL Server / Azure SQL Database.
- Proposed hosting: Azure App Service.
- Development: Visual Studio Code, Git and GitHub.

## Access Management

There is no separate admin website or local password login.

Company IT assigns one of the following Entra application roles:

- Shuttle.Driver
- Shuttle.Passenger

Users with neither role or both roles are denied access.

Local operational user records use Entra tenant and object
identifiers. Existing accounts are never linked by email alone.

Driver-to-shuttle assignments remain operational database
records and require an approved company management process.

## Microsoft Entra Configuration

Company IT must:

1. Confirm Microsoft Entra ID is the approved identity provider.
2. Create a single-tenant web application registration.
3. Configure the application roles.
4. Require user assignment on the enterprise application.
5. Register the HTTPS callback:
   https://COMPANY_HOST/api/auth/callback
6. Register http://localhost:4001/api/auth/callback for
   an approved development environment if required.
7. Supply the tenant ID and application client ID.
8. Configure the client credential securely.
9. Apply organizational MFA and Conditional Access policies.

Do not commit secrets to Git.

## Database

Use the reviewed scripts in server/migrations/mssql
in numeric order for a new database only.

The initial data contains development route and schedule
information. Verify these values before production use.

Production migration requires a reviewed backup,
data mapping and deployment plan.

Historical password columns remain for schema compatibility.
They are not used for application authentication.
Existing password hashes and legacy sessions must be removed
under an approved migration and retention plan.

## Azure Deployment

- Enable a system-assigned managed identity on App Service.
- Configure Azure SQL Microsoft Entra authentication.
- Create a database user for the managed identity.
- Grant only the permissions required by the application.
- Use encrypted database connections.
- Configure private networking and firewall restrictions.
- Store the Entra client credential in an approved secret store.
- Use server/.env.azure.example as a configuration reference.
- Enforce HTTPS.

The current sign-in transaction store is process-local.
Use a single application instance until a shared,
secure transaction store is implemented and tested.

Application sessions expire after 30 minutes.
Immediate directory revocation is not yet implemented.

## Local Development

Install dependencies:

npm --prefix server ci
npm --prefix client ci

Build:

npm --prefix client run build

Configure server/.env using server/.env.example.

Start:

npm start

Use http://localhost:4001.

Without company Entra configuration, sign-in is disabled.

## Verification and Handover

Run all server/tests/test-*.mjs files against the designated
local development and isolated API test databases.

Before production deployment, complete:

- Actual Entra sign-in and role assignment tests.
- Identity lifecycle and session revocation tests.
- Azure managed identity connectivity tests.
- Application security and authorization review.
- Content Security Policy and proxy configuration review.
- Physical GPS and mobile browser testing.
- POPIA and location-data retention review.
- Backup, monitoring and recovery verification.
- Operational driver assignment process.
- Company IT deployment approval.

The existing Render deployment is separate from this branch.
## Passenger Check-in and Shuttle Tracking

Passengers can check in within 150 metres of either
designated stop without requiring the shuttle to be nearby.

- Sandton Gautrain Station
- ADvTECH Waterstone

Waiting passenger records expire after 30 minutes.
Repeated check-ins do not create duplicate waiting records.
Physical boarding and exit retain separate GPS safety checks.
Successful boarding removes the passenger's waiting record.
Driver waiting counts refresh every five seconds.

### Journey Colours

Morning (before 12:00 South African time):
- Station to office: Red
- Office to station: Blue

Afternoon (from 12:00 South African time):
- Office to station: Red
- Station to office: Blue

Journey colours are determined at departure.
The map displays recorded GPS history.
Exact road-matched routing remains a future enhancement.

### Database Migration

The latest release includes:

server/migrations/mssql/005_passenger_waiting.sql

Company IT must review and apply this migration and grant
the application identity the required table permissions.

### Release Validation

- Local functional testing reported successful.
- Production frontend build completed successfully.
- Client and server dependency audits reported zero vulnerabilities.
- Local test authentication is excluded from the company release.
- Actual Azure SQL and Entra ID validation remains required.
- External map and geocoding services require IT and privacy review.

This release is prepared for company IT review, not approved
for immediate production deployment.

