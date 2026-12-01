SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

INSERT INTO dbo.shuttle_state (id, status)
VALUES (1, 'At Stop');

SET IDENTITY_INSERT dbo.routes ON;

INSERT INTO dbo.routes (id, name, start_name, end_name)
VALUES (
    1,
    N'Sandton Gautrain Station - ADvTECH 1 Waterstone',
    N'Sandton Gautrain Station',
    N'ADvTECH 1 Waterstone'
);

SET IDENTITY_INSERT dbo.routes OFF;

SET IDENTITY_INSERT dbo.stops ON;

INSERT INTO dbo.stops
    (id, route_id, name, lat, lng, stop_order)
VALUES
    (1, 1, N'Sandton Gautrain Station', -26.1076, 28.0567, 1),
    (2, 1, N'ADvTECH 1 Waterstone', -26.094, 28.071, 2);

SET IDENTITY_INSERT dbo.stops OFF;

INSERT INTO dbo.departures
    (route_id, departure_time, destination, status)
VALUES
    (1, '15:00', N'Sandton Gautrain Station', 'Scheduled'),
    (1, '15:15', N'Sandton Gautrain Station', 'Scheduled'),
    (1, '15:30', N'Sandton Gautrain Station', 'Scheduled');

INSERT INTO dbo.shuttles (route_id, driver_id, status)
VALUES (1, NULL, 'At Stop');

COMMIT TRANSACTION;
