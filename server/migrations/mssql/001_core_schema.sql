SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

CREATE TABLE dbo.users (
    id INT IDENTITY(1,1) PRIMARY KEY,
    email NVARCHAR(320) NOT NULL UNIQUE,
    name NVARCHAR(200) NOT NULL,
    password_hash NVARCHAR(255) NOT NULL,
    role NVARCHAR(20) NOT NULL
        CHECK (role IN ('admin','driver','passenger')),
    is_active BIT NOT NULL DEFAULT 1,
    created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE dbo.sessions (
    token_hash VARCHAR(64) PRIMARY KEY,
    user_id INT NOT NULL REFERENCES dbo.users(id) ON DELETE CASCADE,
    expires_at DATETIME2(3) NOT NULL
);

CREATE TABLE dbo.routes (
    id INT IDENTITY(1,1) PRIMARY KEY,
    name NVARCHAR(250) NOT NULL,
    start_name NVARCHAR(200) NOT NULL,
    end_name NVARCHAR(200) NOT NULL
);

CREATE TABLE dbo.stops (
    id INT IDENTITY(1,1) PRIMARY KEY,
    route_id INT REFERENCES dbo.routes(id) ON DELETE CASCADE,
    name NVARCHAR(200) NOT NULL,
    lat FLOAT(53),
    lng FLOAT(53),
    stop_order INT NOT NULL
);

CREATE TABLE dbo.departures (
    id INT IDENTITY(1,1) PRIMARY KEY,
    route_id INT REFERENCES dbo.routes(id) ON DELETE CASCADE,
    departure_time NVARCHAR(20) NOT NULL,
    destination NVARCHAR(200) NOT NULL,
    status NVARCHAR(30) DEFAULT 'Scheduled'
);

CREATE TABLE dbo.locations (
    id BIGINT IDENTITY(1,1) PRIMARY KEY,
    user_id INT REFERENCES dbo.users(id),
    lat FLOAT(53) NOT NULL,
    lng FLOAT(53) NOT NULL,
    accuracy FLOAT(53),
    created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE dbo.shuttle_state (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    status NVARCHAR(30) NOT NULL DEFAULT 'At Stop'
);

CREATE TABLE dbo.shuttles (
    id INT IDENTITY(1,1) PRIMARY KEY,
    route_id INT NOT NULL REFERENCES dbo.routes(id),
    driver_id INT REFERENCES dbo.users(id),
    status NVARCHAR(30) NOT NULL DEFAULT 'At Stop'
);

CREATE TABLE dbo.trips (
    id INT IDENTITY(1,1) PRIMARY KEY,
    shuttle_id INT NOT NULL REFERENCES dbo.shuttles(id),
    driver_id INT NOT NULL REFERENCES dbo.users(id),
    origin_stop_id INT NOT NULL REFERENCES dbo.stops(id),
    destination_stop_id INT NOT NULL REFERENCES dbo.stops(id),
    started_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    ended_at DATETIME2(3),
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE TABLE dbo.passenger_boardings (
    id INT IDENTITY(1,1) PRIMARY KEY,
    user_id INT NOT NULL REFERENCES dbo.users(id),
    origin_stop_id INT NOT NULL REFERENCES dbo.stops(id),
    destination_stop_id INT NOT NULL REFERENCES dbo.stops(id),
    trip_key NVARCHAR(100) NOT NULL,
    boarded_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    exited_at DATETIME2(3),
    CHECK (exited_at IS NULL OR exited_at >= boarded_at)
);

CREATE UNIQUE INDEX UX_active_passenger_boarding
ON dbo.passenger_boardings(user_id)
WHERE exited_at IS NULL;

CREATE UNIQUE INDEX UX_active_shuttle_trip
ON dbo.trips(shuttle_id)
WHERE ended_at IS NULL;

CREATE INDEX IX_locations_user_created
ON dbo.locations(user_id, created_at DESC, id DESC);

COMMIT TRANSACTION;
