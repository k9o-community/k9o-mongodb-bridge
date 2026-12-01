# MongoDB Bridge usage guide

For integrators and operators. Each task starts from a project and ends in a result you can check. The extension is a declaration of two data surfaces that a platform driver runs. It has no function, route or Console page to call. The [README](README.md) has the settings and limits, and the [API reference](api-reference.md) lists the surfaces and grants.

## Contents

1. [Bind the bridge to MongoDB](#1-bind-the-bridge-to-mongodb)
2. [Follow the data from end to end](#2-follow-the-data-from-end-to-end)
3. [Change the connection, stop and clean up](#3-change-the-connection-stop-and-clean-up)

## 1. Bind the bridge to MongoDB

**Goal:** Let a project read from MongoDB into a dataset and write a dataset out to MongoDB.

**Before you start**

- A MongoDB deployment the platform can reach. For change capture it is a replica set or a sharded cluster, not a standalone server.
- Its connection details (`<connection-string>`), and permission to install an extension in the project.

**Steps**

1. Install MongoDB Bridge (`mongodb-bridge`) from the catalogue.
2. Give the connection in the binding when the bridge is installed. The binding carries the connection and the host. The extension holds no connection string and receives no secret.
3. If your deployment restricts outbound traffic, allow the platform to reach the host and port in the binding.

**Check**

- The install lists the grants `databridge` `read_analytics`, `databridge` `write_analytics` (both `*`) and `egress` `fetch` on `@binding`, and the two surfaces `analytics_read` and `analytics_write`.

**When it goes wrong**

- The platform cannot reach the host: check the host and port in the binding and your network rules.
- Change capture does not start: confirm the deployment is a replica set or a sharded cluster. A standalone server does not run Change Streams.

**Next:** [Follow the data from end to end](#2-follow-the-data-from-end-to-end).

## 2. Follow the data from end to end

**Goal:** Know what arrives, where it is held, and what leaves.

| Step | What happens |
|---|---|
| In | The platform driver reads from the MongoDB deployment in the binding into a dataset. |
| Held | The extension stores nothing in your project. |
| Out | The platform driver writes dataset documents to the MongoDB deployment in the binding, and to no other host. |

**Check:** The `egress` grant has qualifier `@binding`, so the only host the bridge reaches is the one in the binding.

**Next:** [Change the connection, stop and clean up](#3-change-the-connection-stop-and-clean-up).

## 3. Change the connection, stop and clean up

**Goal:** Replace the connection, or stop using the bridge.

**Steps**

1. To change the connection, update the binding in the project. The extension has no setting to change.
2. To stop, remove the extension from the project. The extension holds no data, so nothing of it remains in your project.

**Check:** The binding shows the new connection, or the extension no longer appears in the project.
