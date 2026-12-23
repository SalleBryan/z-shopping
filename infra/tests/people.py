"""The Staff table and people in it, for the tests of both APIs. As in platform_stack.py."""


def staff_table(resource, name="staff"):
    resource.create_table(
        TableName=name, BillingMode="PAY_PER_REQUEST",
        KeySchema=[{"AttributeName": "shop", "KeyType": "HASH"}, {"AttributeName": "id", "KeyType": "RANGE"}],
        AttributeDefinitions=[{"AttributeName": n, "AttributeType": "S"} for n in ("shop", "id", "person")],
        GlobalSecondaryIndexes=[{
            "IndexName": "person", "Projection": {"ProjectionType": "ALL"},
            "KeySchema": [{"AttributeName": "person", "KeyType": "HASH"}, {"AttributeName": "shop", "KeyType": "RANGE"}],
        }],
    )
    return resource.Table(name)


def works(table, person, role, shop="z-shopping", **more):
    table.put_item(Item={
        "shop": shop, "id": f"person#{person}", "person": person, "role": role, "name": person.capitalize(), "email": f"{person}@example.test",
        "status": "active", "since": "2026-12-01T10:00:00+00:00",
    } | more)
    if role == "owner" and more.get("status", "active") == "active":
        table.update_item(Key={"shop": shop, "id": "owners"}, UpdateExpression="ADD n :one", ExpressionAttributeValues={":one": 1})
