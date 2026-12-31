import { create, insertMultiple } from "@orama/orama";
import { imageDimensionsFromStream, ImageType } from "image-dimensions";

import { Unknown } from "@/common/constants";
import {
  extractLanguage,
  removeFileExtension,
  toSearchable,
} from "@/common/processing";
import {
  CardType as CardTypeSchema,
  SourceType,
  Tag,
} from "@/common/schema_types";
import {
  CardType,
  GoogleDriveResource,
  ImageFolder,
  ImageIndex,
  LocalDirectoryHandleParams,
  LocalFileHandleParams,
  OramaCardDocument,
  RemoteFileHandleParams,
} from "@/common/types";
import { OramaSchema } from "@/common/types";
import { extractNameAndTags, flattenTags } from "@/features/clientSearch/tags";

import {
  DriveMetadata,
  folderMimeType,
  GoogleDriveService,
} from "../googleDrive/GoogleDriveService";

export class Folder {
  constructor(
    public readonly params: LocalDirectoryHandleParams | RemoteFileHandleParams,
    public readonly name: string,
    public readonly parent: Folder | undefined
  ) {}

  unpackName(tags: Map<string, Tag>): {
    language: string | undefined;
    name: string;
    tags: Set<string>;
  } {
    const [language, name] = extractLanguage(this.name);
    const [nameWithNoTags, extractedTags] = extractNameAndTags(name, tags);
    return {
      language,
      name: nameWithNoTags,
      tags: extractedTags,
    };
  }

  getLanguage(tags: Map<string, Tag>): string | undefined {
    const { language } = this.unpackName(tags);
    if (this.parent === undefined) {
      return language;
    }
    return language ?? this.parent.getLanguage(tags);
  }

  getTags(tags: Map<string, Tag>): Set<string> {
    const { tags: extractedTags } = this.unpackName(tags);
    if (this.parent === undefined) {
      return extractedTags;
    }
    return extractedTags.union(this.parent.getTags(tags));
  }

  getFullPath(tags: Map<string, Tag>): Array<string> {
    const { name } = this.unpackName(tags);
    if (this.parent === undefined) {
      return [name];
    }
    return [...this.parent.getFullPath(tags), name];
  }

  registerImage(roots: Map<string, ImageFolder>) {
    const ancestors: Folder[] = [];
    for (
      let folder: Folder | undefined = this;
      folder;
      folder = folder.parent
    ) {
      ancestors.unshift(folder);
    }
    let children = roots;
    let path = "";
    return ancestors.map((folder) => {
      path += "/" + folder.name;
      const id = folder.params.identifier ?? path;
      let node = children.get(id);
      if (!node) {
        node = { name: folder.name, count: 0, children: new Map() };
        children.set(id, node);
      }
      node.count++;
      children = node.children;
      return id;
    });
  }
}

export class Image {
  constructor(
    public readonly params: LocalFileHandleParams | RemoteFileHandleParams,
    public readonly name: string,
    public readonly extension: string,
    public readonly size: number,
    public readonly modifiedTime: Date,
    public readonly height: number,
    public readonly folder: Folder
  ) {}

  unpackName(tags: Map<string, Tag>): {
    language: string | undefined;
    name: string;
    tags: Set<string>;
  } {
    const [language, name] = extractLanguage(this.name);
    const [nameWithNoTags, extractedTags] = extractNameAndTags(name, tags);
    return {
      language: language ?? this.folder.getLanguage(tags),
      name: nameWithNoTags,
      tags: extractedTags.union(this.folder.getTags(tags)),
    };
  }

  getCardType(): CardType {
    return this.folder.name.toLowerCase().includes("cardback")
      ? CardTypeSchema.Cardback
      : this.folder.name.toLowerCase().includes("token")
        ? CardTypeSchema.Token
        : CardTypeSchema.Card;
  }

  getFullPath(tags: Map<string, Tag>): Array<string> | null {
    return [
      ...this.folder.getFullPath(tags),
      this.params.sourceType === SourceType.LocalFile
        ? this.params.fileHandle.name
        : this.params.identifier,
    ];
  }

  getImageId(tags: Map<string, Tag>): string {
    if (this.params.sourceType === SourceType.LocalFile) {
      const resolvedPath = this.getFullPath(tags);
      // fall back on setting filepath to random string if unable to resolve. realistically this should never happen.
      const filePath = resolvedPath
        ? `./${resolvedPath.slice(1).join("/")}`
        : Math.random().toString();
      return filePath;
    }
    if (this.params.sourceType === SourceType.GoogleDrive) {
      return this.params.identifier;
    }
    throw new Error("getImageId not implemented yet for other source types");
  }

  getOramaCardDocument(
    tags: Map<string, Tag>,
    folderIds: string[]
  ): OramaCardDocument {
    const { language, name, tags: extractedTags } = this.unpackName(tags);
    const imageId = this.getImageId(tags);
    return {
      id: imageId,
      folderIds,
      cardType: this.getCardType(),
      name: name,
      searchq: toSearchable(this.name),
      source: this.folder.name, // TODO: verbose naming?
      sourceId: -1,
      sourceVerbose: this.folder.getFullPath(tags).join(" / "),
      dpi: 10 * Math.round((this.height * 300) / 1110 / 10), // TODO: NaN?
      extension: this.extension,
      size: this.size,
      params: this.params,
      language: (language ?? "EN").toUpperCase(),
      tags: Array.from(extractedTags),
      lastModified: this.modifiedTime,
      lastModifiedNumber: this.modifiedTime.valueOf(),
      created: this.modifiedTime, // TODO: wire up properly
      createdNumber: this.modifiedTime.valueOf(), // TODO: wire up properly
      downloadsToday: 0,
      downloadsThisWeek: 0,
      downloadsThisMonth: 0,
      totalDownloads: 0,
      expansionCode: Unknown,
      collectorNumber: Unknown,
      artist: Unknown,
    };
  }
}

abstract class Indexer {
  abstract getSourceType(): SourceType;
  abstract getFolderContents(folder: Folder): Promise<[Image[], Folder[]]>;

  private async exploreFolder(folder: Folder): Promise<Array<Image>> {
    const [imagesInFolder, subfolders] = await this.getFolderContents(folder);

    const validSubfolders = subfolders.filter(
      (subfolder) => !subfolder.name.startsWith("!")
    );

    const imagesFromSubfolders = await Promise.all(
      validSubfolders.map((subfolder) => this.exploreFolder(subfolder))
    );

    return [...imagesInFolder, ...imagesFromSubfolders.flat()];
  }

  public async indexFiles(
    folders: Array<Folder>,
    images: Array<Image>,
    tags: Array<Tag> | undefined
  ): Promise<ImageIndex> {
    const db = create({
      schema: OramaSchema,
      sort: {
        enabled: true,
        unsortableProperties: [
          // every field on OramaCardDocument except `searchq` and `lastModifiedNumber` :)
          "name",
          "source",
          "sourceId",
          "sourceVerbose",
          "cardType",
          "extension",
          "language",
          "tags",
          "dpi",
          "size",
          "id",
          "lastModified",
          "params",
        ],
      },
    });
    const tagsMap = new Map(
      flattenTags(tags ?? []).map((tag) => [tag.name.toLowerCase(), tag])
    );
    const allImages = (
      await Promise.all(folders.map((folder) => this.exploreFolder(folder)))
    )
      .concat([images])
      .flat();

    const seenIds = new Set<string>();
    const uniqueImages = allImages.filter((image) => {
      const id = image.getImageId(tagsMap);
      if (seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    });

    const roots = new Map<string, ImageFolder>();
    const documents = uniqueImages.map((image) =>
      image.getOramaCardDocument(tagsMap, image.folder.registerImage(roots))
    );
    await insertMultiple(db, documents);
    return { oramaDb: db, size: documents.length, folders: roots };
  }
}

export class LocalFilesIndexer extends Indexer {
  getSourceType(): SourceType.LocalFile {
    return SourceType.LocalFile;
  }

  getFolderContents(folder: Folder): Promise<[Image[], Folder[]]> {
    return Promise.all([
      this.getAllImagesInsideFolder(folder),
      this.getAllFoldersInsideFolder(folder),
    ]);
  }

  async getAllFoldersInsideFolder(folder: Folder): Promise<Array<Folder>> {
    const folders: Array<Folder> = [];
    if (folder.params.sourceType === this.getSourceType()) {
      for await (const [name, handle] of folder.params.fileHandle) {
        if (handle instanceof FileSystemDirectoryHandle) {
          folders.push(
            new Folder(
              {
                fileHandle: handle,
                identifier: undefined,
                sourceType: folder.params.sourceType,
              },
              handle.name,
              folder
            )
          );
        }
      }
    }
    return folders;
  }

  async getAllImagesInsideFolder(folder: Folder): Promise<Array<Image>> {
    const images: Array<Image> = [];
    if (folder.params.sourceType === this.getSourceType()) {
      for await (const [name, handle] of folder.params.fileHandle) {
        if (handle instanceof FileSystemFileHandle) {
          const file = await handle.getFile();
          const dimensions = await imageDimensionsFromStream(file.stream());
          if (dimensions !== undefined) {
            images.push(
              new Image(
                {
                  fileHandle: handle,
                  identifier: undefined,
                  sourceType: folder.params.sourceType,
                },
                removeFileExtension(handle.name),
                dimensions.type,
                file.size,
                new Date(file.lastModified),
                dimensions.height,
                folder
              )
            );
          }
        }
      }
    }
    return images;
  }
}

export class GoogleDriveIndexer extends Indexer {
  private readonly parents = new Map<string, Promise<Folder>>();
  private readonly visited = new Set<string>();
  private readonly resourceKeys = new Map<string, string>();

  constructor(private readonly service: GoogleDriveService) {
    super();
  }

  async indexResources(files: DriveMetadata[], tags: Tag[] | undefined) {
    const folders = files
      .filter((file) => file.mimeType === folderMimeType)
      .map((file) => {
        const folder = this.createFolder(file);
        this.parents.set(file.id, Promise.resolve(folder));
        return folder;
      });
    const images = await Promise.all(
      files
        .filter((file) => file.mimeType !== folderMimeType)
        .map(async (file) =>
          this.createImage(await this.getParent(file.parents?.[0]), file)
        )
    );
    return this.indexFiles(folders, images, tags);
  }

  private createFolder(
    file: GoogleDriveResource & { name: string },
    parent?: Folder
  ) {
    if (file.resourceKey) this.resourceKeys.set(file.id, file.resourceKey);
    return new Folder(
      {
        sourceType: this.getSourceType(),
        identifier: file.id,
        fileHandle: undefined,
      },
      file.name,
      parent
    );
  }

  private getParent(id?: string): Promise<Folder> {
    const fallback = () => this.createFolder({ id: "", name: "Google Drive" });
    if (!id) return Promise.resolve(fallback());
    const cached = this.parents.get(id);
    if (cached) return cached;
    const parent = this.service
      .getFileById({ id })
      .then((file) => this.createFolder(file), fallback);
    this.parents.set(id, parent);
    return parent;
  }

  async getFolderContents(folder: Folder): Promise<[Image[], Folder[]]> {
    const id = folder.params.identifier;
    if (!id || this.visited.has(id)) return [[], []];
    this.visited.add(id);
    const files = await this.service.getFolderContents({
      id,
      resourceKey: this.resourceKeys.get(id),
    });
    const images: Image[] = [];
    const folders: Folder[] = [];
    for (const file of files) {
      if (file.mimeType === folderMimeType)
        folders.push(this.createFolder(file, folder));
      else images.push(this.createImage(folder, file));
    }
    return [images, folders];
  }

  getSourceType(): SourceType.GoogleDrive {
    return SourceType.GoogleDrive;
  }

  private createImage(folder: Folder, file: DriveMetadata): Image {
    const nameParts = file.name.split(".");
    const extension =
      nameParts.length > 1 ? nameParts[nameParts.length - 1] : "";
    return new Image(
      {
        sourceType: this.getSourceType(),
        identifier: file.id,
        fileHandle: undefined,
      },
      removeFileExtension(file.name),
      extension,
      parseInt(file.size),
      new Date(file.modifiedTime),
      // TODO: createdTime!
      file.imageMediaMetadata?.height ?? 0,
      folder
    );
  }
}
