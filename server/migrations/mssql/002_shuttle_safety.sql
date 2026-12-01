SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

CREATE TABLE dbo.shuttle_stop_visits (
    id BIGINT IDENTITY(1,1) PRIMARY KEY,
    shuttle_id INT NOT NULL REFERENCES dbo.shuttles(id),
    stop_id INT NOT NULL REFERENCES dbo.stops(id),
    trip_id INT REFERENCES dbo.trips(id),

    arrived_at DATETIME2(3) NOT NULL,
    ready_at DATETIME2(3),

    ready_reason NVARCHAR(30) CHECK (
        ready_reason IN (
            'passenger_threshold',
            'waiting_timeout'
        )
    ),

    driver_confirmed_at DATETIME2(3),
    departed_at DATETIME2(3),
    completed_at DATETIME2(3),

    created_at DATETIME2(3) NOT NULL
        DEFAULT SYSUTCDATETIME(),

    CONSTRAINT departure_requires_confirmation CHECK (
        departed_at IS NULL
        OR driver_confirmed_at IS NOT NULL
    ),

    CONSTRAINT confirmation_requires_readiness CHECK (
        driver_confirmed_at IS NULL
        OR ready_at IS NOT NULL
    ),

    CONSTRAINT completion_requires_departure CHECK (
        completed_at IS NULL
        OR departed_at IS NOT NULL
    ),

    CONSTRAINT valid_event_order CHECK (
        (ready_at IS NULL OR ready_at >= arrived_at)
        AND (
            driver_confirmed_at IS NULL
            OR (
                ready_at IS NOT NULL
                AND driver_confirmed_at >= ready_at
            )
        )
        AND (
            departed_at IS NULL
            OR (
                driver_confirmed_at IS NOT NULL
                AND departed_at >= driver_confirmed_at
            )
        )
        AND (
            completed_at IS NULL
            OR (
                departed_at IS NOT NULL
                AND completed_at >= departed_at
            )
        )
    )
);

CREATE UNIQUE INDEX UX_active_shuttle_visit
ON dbo.shuttle_stop_visits(shuttle_id)
WHERE completed_at IS NULL;

COMMIT TRANSACTION;
