# MongoDB Bridge

The MongoDB Bridge (slug `mongodb-bridge`) connects K9O datasets to MongoDB. It declares two data surfaces: one reads from MongoDB into a dataset, the other writes a dataset out to MongoDB. The connection comes from the binding you set when you install the bridge in a project, and a platform driver runs the connection. It connects to the MongoDB deployment named in that binding.

## Contents

1. [Quick start](#1-quick-start)
2. [What it does and does not do](#2-what-it-does-and-does-not-do)
3. [Requirements](#3-requirements)
4. [Install and configure](#4-install-and-configure)
5. [Troubleshooting](#5-troubleshooting)
6. [What it stores and where it sends data](#6-what-it-stores-and-where-it-sends-data)
7. [Limits](#7-limits)
8. [Placeholders](#8-placeholders)
9. [Where to go next](#9-where-to-go-next)

## 1. Quick start

1. Install the extension in your project from the catalogue ([section 4](#4-install-and-configure)).
2. Bind it to your MongoDB deployment by giving the connection in the binding ([section 3](#3-requirements) lists what the deployment needs).
3. If your deployment restricts outbound traffic, allow the platform to reach the host and port in the binding ([section 3](#3-requirements)).

Once the bridge is bound, a dataset the binding feeds or reads is queried with SQL through the SDK (`@k9o/core`, `K9O_API_KEY` in the environment):

`snippets/illustrative/query-the-dataset.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
import { createClient, KError } from "@k9o/core";

const k9o = createClient({
  orgSlug: "<org-slug>",
  projectSlug: "<project-slug>",
  apiKey: process.env.K9O_API_KEY,
});

try {
  const { data, meta } = await k9o.query("SELECT * FROM dataset.<dataset-slug> LIMIT 10");
  console.log(data, meta.truncated);
} catch (e) {
  if (e instanceof KError) console.error(e.code, e.message);
  else throw e;
}
```

`query` returns `{ data, meta }`: `data` is the array of rows and `meta.truncated` is `true` when the row cap cut the result short. A failure throws `KError`, and the catch block prints its `code` and `message`.

The [usage guide](usage-guide.md) walks through the tasks. The `<org-slug>`, `<project-slug>` and `<dataset-slug>` placeholders are listed in [section 8](#8-placeholders).

## 2. What it does and does not do

**It does**

- Declare an analytics read surface (`analytics_read`, target `install-bound`, sink vendor `mongodb`) and an analytics write surface (`analytics_write`, target `install-bound`, source vendor `mongodb`).
- Declare the `databridge` grants `read_analytics` and `write_analytics` (qualifier `*`) and an `egress` `fetch` grant on `@binding`, the host in the install's binding.
- Take the connection from the install's binding, so the manifest holds no connection string and no host.

**It does not**

- Serve a Console page, a runtime API or background logic. The manifest sets `console`, `runtime_api` and `background_logic` to `null`.
- Declare a function, a table, a migration or a schema block.
- Declare any `documents`, `collections`, `attributes` or `webhooks` grant.
- Carry a pricing block.
- Run Change Streams against a standalone MongoDB server. Change Streams need a replica set or a sharded cluster.

## 3. Requirements

| Need | Detail |
|---|---|
| MongoDB deployment | One the platform driver can reach from the host in the binding. |
| Topology for change capture | A replica set or a sharded cluster. A standalone server does not run Change Streams. |
| Binding | The connection details, set when the bridge is installed in a project. The extension never receives a secret. |
| Network | If your deployment restricts outbound traffic, allow the platform to reach the host and port in the binding. |
| Grants | `databridge` `read_analytics` and `write_analytics` (`*`); `egress` `fetch` (`@binding`). The manifest declares them. |

## 4. Install and configure

Install the bridge in the project from the catalogue, then bind it to your MongoDB deployment.

The extension declares no install settings. Everything about the connection is part of the binding.

| Setting | Type | Default | Range | Effect |
|---|---|---|---|---|
| none | | | | The connection, the database and the egress host come from the binding. |

The connection string in the binding is `<connection-string>`: a `mongodb://` or `mongodb+srv://` string with a host. A `mongodb+srv://` string carries no port, because DNS supplies it. The database name is 1 to 64 characters and contains none of `/ \ . " $ * < > : | ?` and no null character.

## 5. Troubleshooting

The extension returns no error, because it has no function or route.

| You see | Cause | Fix |
|---|---|---|
| The platform cannot connect | The connection string has a scheme other than `mongodb://` or `mongodb+srv://`, has no host, or does not parse. | Use a `mongodb://` or `mongodb+srv://` string. Percent-encode special characters in the user name and password. |
| The platform cannot connect with a `mongodb+srv://` string | The string names a port. | Remove the port. DNS supplies it. |
| The platform cannot reach the host | Outbound traffic to the host and port is blocked. | Allow the host and port in your network rules. |
| Change capture does not start | The deployment is a standalone server. | Use a replica set or a sharded cluster. |
| The database name is refused | It is longer than 64 characters or holds a character listed in section 4. | Choose a valid name. |

## 6. What it stores and where it sends data

The extension stores nothing. It has no tables, no migrations and no schema. It writes no log line.

Data moves between the platform and the MongoDB deployment named in the binding, and to no other host. The `egress` grant on `@binding` is what allows that host. The extension names no host itself, so there is nothing to allow-list beyond the host you bind.

## 7. Limits

| Limit | Value |
|---|---|
| Database name | 64 characters |
| Request size, rate, timeout | none set by the extension; the platform applies its own |

## 8. Placeholders

| Placeholder | Stands for | Where to find it |
|---|---|---|
| `<connection-string>` | Your MongoDB connection string, `mongodb://` or `mongodb+srv://`. | Your MongoDB provider's connection panel, or your operator. |
| `<org-slug>` | Your organization slug. | The Console, in the organization settings. |
| `<project-slug>` | The slug of the project the extension is installed in. | The Console, in the project settings. |
| `<dataset-slug>` | The dataset the binding reads from or writes to. | The operator who created the binding, or the Datasets page in the Console. |

## 9. Where to go next

- [Usage guide](usage-guide.md): bind the bridge, follow the data, change the connection.
- [API reference](api-reference.md): the surfaces and the grants.
