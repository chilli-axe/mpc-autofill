import string
from itertools import batched

import django.contrib.postgres.indexes
from django.db import migrations, models

import cardpicker.models


def populate_searchq(apps, schema_editor):
    Face = apps.get_model("cardpicker", "CanonicalCardFace")
    faces = Face.objects.using(schema_editor.connection.alias)
    punctuation = str.maketrans("", "", string.punctuation + "’")
    for batch in batched(faces.only("pk", "name").order_by("pk").iterator(), 1000):
        for face in batch:
            name = face.name.lower().replace("-", " ").translate(punctuation)
            face.searchq = " ".join(name.split())
        faces.bulk_update(batch, ["searchq"])


class Migration(migrations.Migration):
    dependencies = [
        ("cardpicker", "0060_canonical_card_faces"),
    ]

    operations = [
        migrations.RemoveIndex(model_name="canonicalcardface", name="canonical_face_name_exact"),
        migrations.RemoveIndex(model_name="canonicalcardface", name="canonical_face_name_trigram"),
        migrations.AddField(
            model_name="canonicalcardface",
            name="searchq",
            field=models.TextField(editable=False, null=True),
        ),
        migrations.RunPython(populate_searchq, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="canonicalcardface",
            name="searchq",
            field=models.TextField(editable=False),
        ),
        migrations.AddIndex(
            model_name="canonicalcardface",
            index=models.Index(cardpicker.models.FoldCardName("searchq"), name="canonical_face_name_exact"),
        ),
        migrations.AddIndex(
            model_name="canonicalcardface",
            index=django.contrib.postgres.indexes.GinIndex(
                django.contrib.postgres.indexes.OpClass(cardpicker.models.FoldCardName("searchq"), name="gin_trgm_ops"),
                name="canonical_face_name_trigram",
            ),
        ),
    ]
