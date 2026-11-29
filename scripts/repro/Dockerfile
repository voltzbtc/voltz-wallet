# The environment the Android release of Voltz Wallet is built and verified in. See
# docs/reproducible-build.md.
#
# Every input is pinned: the base image by digest, the Android command line tools, Node and
# bundletool by checksum, and the SDK packages by version, with each package's revision checked
# after the install. The build runs as the user `admin` with its home at /home/admin, the project at
# build/voltz-app and the SDK at build/tools/android-sdk under that home, because the native
# libraries carry the absolute paths they were compiled from (the project's node_modules and the
# Gradle cache), so a build from any other path differs from the published releases.

# Eclipse Temurin 21.0.13+9 on Ubuntu 24.04, the JDK the releases are built with.
FROM eclipse-temurin:21.0.13_9-jdk-noble@sha256:bc12ebd88ffa6dda0092940e179365b05aef8d813b867f9df5a1f168c9a44feb

ARG BUILD_USER=admin
ARG CMDLINE_TOOLS_ZIP=commandlinetools-linux-16111833_latest.zip
# Google publishes SHA-1 in its repository index (repository2-3.xml, cmdline-tools;23.0).
ARG CMDLINE_TOOLS_SHA1=e025545c62a8e64c7559119566a569fb1dec5f60
ARG CMDLINE_TOOLS_SHA256=0877a1d048fe4a24efe2eff536ca4223f7adeb58648bb81909d33c446918cfa8
ARG NODE_VERSION=22.23.4
ARG NODE_SHA256=1805bcd35e6815559bd2eb97db438d3fdb0eb3a5e6a977b7c1badca76337e9ce
ARG BUNDLETOOL_VERSION=1.18.3
ARG BUNDLETOOL_SHA256=a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29

# The tools that fetch and unpack sources; none of them writes into the APK.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates curl git perl python3 unzip xz-utils zip \
 && rm -rf /var/lib/apt/lists/*

# The base image names uid 1000 ubuntu; the build user takes that uid, which the release machine uses.
RUN userdel --remove ubuntu \
 && useradd --uid 1000 --create-home --home-dir /home/${BUILD_USER} --shell /bin/bash ${BUILD_USER}
USER ${BUILD_USER}
ENV HOME=/home/${BUILD_USER}
ENV TOOLS=/home/${BUILD_USER}/build/tools
ENV ANDROID_HOME=${TOOLS}/android-sdk \
    ANDROID_SDK_ROOT=${TOOLS}/android-sdk \
    GRADLE_USER_HOME=/home/${BUILD_USER}/.gradle
ENV PATH=${TOOLS}/node-22/bin:${ANDROID_HOME}/cmdline-tools/latest/bin:${PATH}
# Fixed so the build does not depend on the caller's locale; the locale of the release machine's
# build was not recorded.
ENV LANG=C LC_ALL=C LANGUAGE= TZ=UTC

RUN mkdir -p ${ANDROID_HOME}/cmdline-tools \
 && cd /tmp \
 && curl -fsSLo cmdline-tools.zip https://dl.google.com/android/repository/${CMDLINE_TOOLS_ZIP} \
 && echo "${CMDLINE_TOOLS_SHA1}  cmdline-tools.zip" | sha1sum -c - \
 && echo "${CMDLINE_TOOLS_SHA256}  cmdline-tools.zip" | sha256sum -c - \
 && unzip -q cmdline-tools.zip -d ${ANDROID_HOME}/cmdline-tools \
 && mv ${ANDROID_HOME}/cmdline-tools/cmdline-tools ${ANDROID_HOME}/cmdline-tools/latest \
 && rm cmdline-tools.zip

# Building this image accepts the Android SDK license, as installing these packages anywhere does.
# sdkmanager checks each package against the checksum in Google's repository index; the revision
# of each is checked below, so a later revision published under the same name stops the build
# instead of entering it. Platform-tools has no versioned name, and the Android Gradle Plugin would
# install the newest at build time when it is missing, so it is installed here at the revision the
# builds used (37.0.3) and a newer one stops the image build until the revision is bumped here.
RUN yes | sdkmanager --licenses > /dev/null \
 && sdkmanager --install \
      "platforms;android-36" "platforms;android-35" \
      "build-tools;36.0.0" "build-tools;35.0.0" \
      "ndk;27.1.12297006" "cmake;3.22.1" "platform-tools" > /dev/null \
 && grep -qx 'Pkg.Revision=2' ${ANDROID_HOME}/platforms/android-36/source.properties \
 && grep -qx 'Pkg.Revision=2' ${ANDROID_HOME}/platforms/android-35/source.properties \
 && grep -qx 'Pkg.Revision=36.0.0' ${ANDROID_HOME}/build-tools/36.0.0/source.properties \
 && grep -qx 'Pkg.Revision=35.0.0' ${ANDROID_HOME}/build-tools/35.0.0/source.properties \
 && grep -qx 'Pkg.Revision = 27.1.12297006' ${ANDROID_HOME}/ndk/27.1.12297006/source.properties \
 && grep -qx 'Pkg.Revision = 3.22.1' ${ANDROID_HOME}/cmake/3.22.1/source.properties \
 && grep -Eqx 'Pkg.Revision ?= ?37\.0\.3' ${ANDROID_HOME}/platform-tools/source.properties \
 && rm -rf ${HOME}/.android ${HOME}/.temp

RUN cd /tmp \
 && curl -fsSLo node.tar.xz https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz \
 && echo "${NODE_SHA256}  node.tar.xz" | sha256sum -c - \
 && tar -xJf node.tar.xz -C ${TOOLS} \
 && mv ${TOOLS}/node-v${NODE_VERSION}-linux-x64 ${TOOLS}/node-22 \
 && rm node.tar.xz

RUN curl -fsSLo ${TOOLS}/bundletool.jar \
      https://github.com/google/bundletool/releases/download/${BUNDLETOOL_VERSION}/bundletool-all-${BUNDLETOOL_VERSION}.jar \
 && echo "${BUNDLETOOL_SHA256}  ${TOOLS}/bundletool.jar" | sha256sum -c -

COPY --chown=${BUILD_USER} build-in-container.sh compare.py hbc-strings.py extract-inputs.py ${TOOLS}/repro/
WORKDIR /home/${BUILD_USER}/build
